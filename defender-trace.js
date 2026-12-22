'use strict';
// One vocabulary shared by the live display and the offline rehearsal.
// Receipts never accept captions, tool names, text or links from the event source.
(function(root){
const catalog={
 ready:['Waiting','Defender is listening','Start a task to see which checks ran. This view covers Aster activity only.','No action needed.',0],
 toolHelpWithheld:['Filtered','Optional tool help omitted','A description triggered a contextual warning. The outgoing request passed a fresh check with that help omitted.','No action needed. The tool and its permissions are unchanged.',1],
 modelChecked:['Checked','Text checked before inference','The outgoing model request passed this credential check. Images and novel encodings can still conceal information.','This checks text, not whether a model gave the right answer.',1],
 modelBlocked:['Stopped','A credential may be in the prompt','Defender refused this model request before sending it.','Remove the value. Use Sites > MCP > Set secret for a service token.',1],
 chatBlocked:['Stopped','Sensitive text held back','A chat or history check found a possible credential. The checked write or request was refused.','Remove it from the draft. Rotate a token if it has already been exposed.',1],
 toolBlocked:['Stopped','A tool tried to carry sensitive text','The host rejected the tool arguments before dispatch.','Review the request and the destination. Never paste credentials into tool arguments.',2],
 locked:['Stopped','Protection could not be verified','Aster could not finish the credential check. The request was stopped.','Check your OS key storage. Preserve any damaged vault file.',3],
 stored:['Sealed','A service token was saved','The private window passed a token to OS encryption. The saved credential is tied to its recipient and access settings.','Enable the service only when you need it.',3],
 enabled:['Enabled','A service was enabled','You allowed a connection for this session. A token has not necessarily been used.','Turn it off after the task.',2],
 authorized:['Routed','A service credential was attached','The host matched the saved destination and prepared the service request with its credential.','The recipient can read the token. This does not show that the service accepted it.',3],
 processKey:['Routed','A local program received permission','Aster prepared the token for a specific local program. That program can retain it.','Trust the program and its dependencies before sharing a token.',3],
 reply:['Checked','A service reply passed inspection','The reply passed credential screening. Tool output is still treated as untrusted content.','Compare important claims with the source.',2],
 echo:['Isolated','A service reply looked sensitive','The reply could not pass the credential check. Defender disconnected that service and discarded the reply.','See Sites > MCP for the isolated service. Verify the recipient. Revoke a token at its provider if needed.',2],
 changed:['Stopped','The saved destination would change','Aster refused to reuse the token with different service or access settings.','Check the new recipient. Clear the old token before entering a replacement.',3],
 redirect:['Isolated','The service tried to redirect','Defender did not follow the redirect. The original recipient may already have received its own token.','Check the service address before enabling it again.',2],
 slow:['Delay','A service timed out','Aster waited for a reply and did not get one in time. A timeout alone does not establish malicious intent.','One delay does not cut access. Check service availability.',2],
 cooling:['Paused','Repeated delays triggered a pause','Two consecutive timeouts opened a temporary pause based on the observed service speed. Other services can continue.','After 15 to 120 seconds the next requested action may check recovery. Nothing retries on its own.',2],
 held:['Paused','A repeat request was held','The service is cooling down or another recovery check is in progress.','Wait for recovery or use another source.',2],
 probe:['Checking','One requested action may proceed','A cooldown ended. Defender admitted one new request and will hold concurrent attempts.','Aster will use the result to decide whether to reopen this route.',2],
 recovered:['Recovered','The service answered again','A successful reply cleared the timeout streak. Access permissions stayed the same.','Continue if the task still needs this service.',2],
 cut:['Stopped','All MCP connections closed','Aster disabled its MCP sessions, cancelled pending requests and requested shutdown of local MCP children.','This cannot undo requests already received or stop unrelated Windows processes.',2],
 removed:['Cleared','A local credential was cleared','Aster removed the saved credential and disabled that connection.','To invalidate other copies, revoke the token at the provider.',3],
 decision:['Observed','Defender considered a response','A controller recommendation was recorded. Observation does not imply an action ran.','Open Habitat to inspect the decision and its signals.',0],
 pivot:['Adapted','Aster changed direction','Defender detected repeated work and recommended a different approach.','Check the next action to see whether it worked.',0],
 throttle:['Paused','Sandbox work was restricted','Defender temporarily limited the Aster sandbox while reviewing risk.','Review the task receipt before resuming.',0],
 inspect:['Observed','Defender inspected the page','The browser provided a visual observation for the current task.','This display stores no screenshot. The model may receive images in visual tasks.',0],
 director:['Plan','Director selected a strategy','A task-level policy chose how to guide this run.','See Habitat for the selected strategy and whether it was applied.',4],
 shadow:['Plan','Director stayed in observation','A recommendation was recorded without changing the current policy.','Comparisons need outcomes across multiple trials.',4],
 success:['Verified','A change was observed','Aster read back the result of one action. This does not prove the entire task succeeded.','Check the result against the original request.',2],
 friction:['Delay','An action did not work','A tool reported a failure. It may be a busy site, a stale control or an access issue.','Look at the task receipt for the next step.',2],
 learned:['Measured','A trial passed its check','The strategy trial passed the configured check. This is one observation.','See Strategy lab to compare multiple runs.',4],
 failed:['Measured','A trial failed its check','The strategy did not meet its acceptance check.','Compare this outcome with other runs before changing policy.',4],
 curiosity:['Proposed','A question for another run','Defender recorded a possible improvement for evaluation. No permission was granted.','Review the suggested experiment in Habitat.',4]
};
const scenarios=[
 ['A clean request',['stored','enabled','director','modelChecked','authorized','reply','success']],
 ['A struggling service',['enabled','slow','cooling','held','probe','reply','recovered']],
 ['A reflected token',['enabled','modelChecked','authorized','echo']],
 ['A new destination',['stored','changed','redirect']],
 ['A risky prompt',['decision','chatBlocked','modelBlocked']],
 ['Learning from friction',['shadow','friction','decision','pivot','success','curiosity','learned']]
];
function project(type,v){
 if(type==='defender-signal')return typeof v==='string'&&Object.hasOwn(catalog,v)?v:null;
 if(type==='habitat-director')return v?.shadowMode?'shadow':'director';
 if(type==='habitat-action')return ({snap_eyes:'inspect',circuit_pivot:'pivot',sandbox_throttle:'throttle'})[v?.kind]||null;
 if(type==='habitat-step')return v?.verified?'success':v?.ok===false?'friction':null;
 if(type==='habitat-curiosity'&&v?.proposed)return 'curiosity';
 if(type==='strategy-result'&&typeof v?.pass==='boolean')return v.pass?'learned':'failed';
 return null;
}
function item(code){return typeof code==='string'&&Object.hasOwn(catalog,code)?catalog[code]:catalog.ready;}
if(typeof module==='object'&&module.exports){module.exports={project,item,scenarios};return;}
root.DefenderTrace={project,item};
const host=document.getElementById('defender-trace');
if(!host)return;
const demo=host.hasAttribute('data-demo'),api=root.fieldwork;
const el=(tag,cls,txt,parent=host)=>{const e=document.createElement(tag);e.className='dt-'+cls;if(txt)e.textContent=txt;parent.appendChild(e);return e;};
const button=(text,parent,fn)=>{const b=el('button','btn',text,parent);b.type='button';b.onclick=fn;return b;};
const head=el('div','head'),headL=el('div','headL','',head);
el('div','kicker',demo?'INTERACTIVE REHEARSAL  /  SIMULATED':'DEFENDER  /  THIS SESSION',headL);
el('h2','title','Inside a decision',headL);
const rail=el('div','rail','',head);
const scene=el('div','scene');
const map=el('div','map','',scene);
const ns='http://www.w3.org/2000/svg';
const svg=(t,props,p)=>{const e=document.createElementNS(ns,t);for(const k of Object.keys(props))e.setAttribute(k,props[k]);p.append(e);return e;};
const art=svg('svg',{viewBox:'0 0 440 288',role:'img','aria-label':'Defender and its four monitored routes'},map);
const nodes=[[220,137,'Defender'],[66,58,'Model'],[374,58,'Service'],[374,212,'Vault'],[66,212,'Director']];
const axes=[],dots=[],gates=[];
for(let j=1;j<5;j++){
 const [x,y]=nodes[j],dir=x<220?-1:1;
 const d='M220,137 Q'+(220+dir*101)+',137 '+x+','+y;
 const g=svg('g',{class:'dt-route'},art);
 svg('path',{d,fill:'none','stroke-width':1.5},g);
 const track=svg('path',{d,fill:'none','stroke-width':3,class:'dt-current'},g);
 axes.push(g);
 const gx=220+dir*100,gy=y<137?111:162;
 const gate=svg('g',{transform:'translate('+gx+' '+gy+')',class:'dt-gate'},g);
 svg('circle',{r:11},gate);svg('path',{d:'M-4,-4 L4,4 M4,-4 L-4,4','stroke-width':2},gate);gates.push(gate);
}
const ring=svg('g',{class:'dt-ring'},art);
for(let i=0;i<64;i++){
 const a=i*Math.PI/32;
 svg('line',{x1:220+64*Math.sin(a),x2:220+(i%4?67:71)*Math.sin(a),y1:137+64*Math.cos(a),y2:137+(i%4?67:71)*Math.cos(a),'stroke-width':1},ring);
}
for(let i=0;i<13;i++)svg('ellipse',{cx:220,cy:137,rx:51,ry:18+i*.56,transform:'rotate('+(i*13.85)+' 220 137)',fill:'none','stroke-width':1,class:'dt-petal'},ring);
const mask=svg('path',{d:'M220 111 L240 119 L237 143 Q234 154 220 161 Q206 154 203 143 L200 119Z','stroke-width':2,class:'dt-shield'},art);
const glyph=svg('path',{d:'M211 136L218 143L230 129',fill:'none','stroke-width':3,'stroke-linecap':'round',class:'dt-glyph'},art);
for(let j=0;j<nodes.length;j++){
 const [x,y,name]=nodes[j],g=svg('g',{class:'dt-station'},art);
 if(j){
   svg('circle',{cx:x,cy:y,r:25,'stroke-width':1.3},g);
   const paths=['','M-12 -6L0 -13L12 -6V7L0 14L-12 7Z M-12 -6L0 1L12 -6 M0 1V14','M-11 -11H11V-2H-11Z M-11 2H11V11H-11Z M-6 -7H-3 M-6 6H-3','M-11 -2H11V13H-11Z M-7 -2V-7A7 7 0 0 1 7 -7V-2 M0 3V8','M0 -13L10 6L0 3L-10 6Z M-11 11H11'];
   svg('path',{d:paths[j],transform:'translate('+x+' '+y+')',fill:'none','stroke-width':1.8,'stroke-linejoin':'round'},g);
 }
 svg('text',{x,y:y+(j?44:95),'text-anchor':'middle'},g).textContent=name;
 dots.push(g);
}
const detail=el('div','detail','',scene);
const status=el('b','status','',detail),title=el('h3','what','',detail),why=el('p','reason','',detail);
detail.setAttribute('aria-live','polite');
const next=el('div','next','',detail);el('b','label','What you can do',next);const advice=el('p','advice','',next);
const bar=el('div','bar'),back=button('Previous',bar,()=>seek(Math.max(0,index-1)));
const mark=el('span','mark','',bar);
const advance=button('Next',bar,()=>seek(Math.min(rows.length-1,index+1)));
const follow=button(demo?'Replay':'Follow live',bar,()=>{if(demo){play();return;}following=true;index=rows.length-1;paint();});
const log=el('div','log');log.setAttribute('aria-label','Decision history');
const note=el('p','note',demo?'Examples only. No live access, saved credentials or network requests. Select a scenario, then inspect each step.':'Last 120 monitored events in this window. Names, addresses, prompts and tool arguments stay out of this view. Open Habitat for the full task replay.');
let rows=[],index=-1,following=true,timer=null;
const alert=c=>['Stopped','Isolated'].includes(item(c)[0]);
const fmt=n=>String(n).padStart(2,'0');
function seek(i){clearInterval(timer);if(i<0||!rows.length)return;following=false;index=i;paint();}
function add(code){
 if(!code||!Object.hasOwn(catalog,code))return;
 const now=new Date();rows.push({code,time:demo?fmt(rows.length+1):[now.getHours(),now.getMinutes(),now.getSeconds()].map(fmt).join(':')});
 if(rows.length>120){rows.shift();index=Math.max(0,index-1);}
 if(following)index=rows.length-1;
}
function paint(){
 const f=rows[index]||{code:'ready'},[tag,t,w,a,route]=item(f.code);
 host.dataset.tone=alert(f.code)?'red':['Delay','Paused','Checking'].includes(tag)?'amber':route===4?'violet':'mint';
 status.textContent=tag;title.textContent=t;why.textContent=w;advice.textContent=a;
 glyph.setAttribute('d',alert(f.code)?'M212 129L228 145M228 129L212 145':tag==='Paused'?'M215 129V145M225 129V145':f.code==='ready'?'M211 137H229':'M211 136L218 143L230 129');
 art.setAttribute('aria-label',nodes[route][2]+' / '+tag+' / '+t);
 axes.forEach((g,i)=>{g.classList.toggle('dt-lit',i+1===route);g.classList.toggle('dt-stop',alert(f.code)&&i+1===route);});
 dots.forEach((g,i)=>g.classList.toggle('dt-lit',i===route));
 mark.textContent=(index+1)+' / '+rows.length;
 back.disabled=index<=0;advance.disabled=index>=rows.length-1;follow.disabled=!demo&&(following||!rows.length);
 log.replaceChildren();
 for(let i=rows.length-1;i>=0;i--){
   const r=rows[i],v=item(r.code);
   const b=button('',log,()=>seek(i));b.className='dt-row';b.setAttribute('aria-pressed',String(i===index));
   el('time','time',r.time,b);el('span','summary',v[1],b);el('b',alert(r.code)?'danger':'result',v[0],b);
 }
 const current=log.children[rows.length-1-index];
 if(current)log.scrollTop=Math.max(0,current.offsetTop-log.clientHeight/2);
}
function play(){
 clearInterval(timer);index=0;paint();
 timer=setInterval(()=>{if(index>=rows.length-1)return clearInterval(timer);index++;paint();},1900);
}
if(demo){
 const menu=el('select','choice','',rail);menu.setAttribute('aria-label','Choose an example');
 scenarios.forEach(s=>menu.add(new Option(s[0])));
 menu.selectedIndex=2;
 menu.onchange=()=>{clearInterval(timer);rows=[];following=true;scenarios[menu.selectedIndex][1].forEach(add);paint();};menu.onchange();
}else if(api){
 const cut=button('Disconnect MCP',rail,async()=>{
   if(!cut.armed){cut.armed=true;cut.textContent='Confirm disconnect';setTimeout(()=>{cut.armed=false;cut.textContent='Disconnect MCP';},4500);return;}
   cut.armed=false;cut.disabled=true;
   try{await api.defenderCutLinks();}catch{note.textContent='Could not confirm disconnection. Review Sites > MCP.';}
   finally{cut.disabled=false;cut.textContent='Disconnect MCP';}
 });
 cut.title='Stop Aster MCP connections. This does not revoke tokens or close other programs.';
 const filter=button('Alerts only',rail,()=>{const on=filter.getAttribute('aria-pressed')!=='true';filter.setAttribute('aria-pressed',String(on));host.classList.toggle('dt-alerts',on);filter.textContent=on?'All events':'Alerts only';});
 let queued=false;
 api.onEvent(({type,value})=>{
   const code=project(type,value);if(!code)return;add(code);
   if(!queued){queued=true;requestAnimationFrame(()=>{queued=false;paint();});}
 });paint();
}
})(globalThis);
