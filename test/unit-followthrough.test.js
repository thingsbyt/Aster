'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {runUnitAgent}=require('../unit-loop');
const {RunControl}=require('../run-control');
const {boundary}=require('../defender-boundary');
const {SecretVault}=require('../secret-vault');
const {PipStudio}=require('../pip-studio');
const tab='https://example.org/papers/22';
const goal='Read the active article and give its main finding.';
const read={action:'read_article'};
const proof=()=>JSON.stringify({url:tab,title:'Sample',text:'The measured yield was 12 kg.'});
function fixture(script,{run,patch={},onWork}={}){
  const control=new RunControl(),guard=boundary(new SecretVault());
  const ctx={work:[],tools:[],requests:[],control,url:tab};
  const deps={
    endpoint:'http://127.0.0.1:8081/v1',model:'fixture',modelContext:131072,
    desktopTools:true,control,activeSignal:control.signal,profileJson:'{}',maxSteps:10,
    getViewUrl:()=>ctx.url,guardGenerated:guard.check,
    pipWork:e=>{ctx.work.push(e);onWork?.(e,ctx);},
    fetchFn:async(url,init)=>{
      guard.beforeModel(url,init);
      ctx.requests.push(JSON.parse(init.body));
      const step=typeof script==='function'?script(ctx):script.shift();assert.notEqual(step,undefined,'unexpected model request');
      return Response.json(typeof step==='string'?{role:'assistant',content:step}:{
        role:'assistant',content:'',tool_calls:[step].flat().map(({tool,...x},i)=>({
          type:'function',id:'f'+ctx.requests.length+'_'+i,
          function:{name:tool||'browse',arguments:JSON.stringify(x)}
        }))
      });
    },
    readCompletion:async r=>r.json(),
    runLegacyTool:async(name,args)=>{
      ctx.tools.push(name);
      if(run)return run(name,args,ctx);
      if(name==='read_article')throw Error('Extraction timed out');
      return proof();
    },
    ...patch
  };
  return Object.assign(ctx,{start:(q=goal)=>runUnitAgent(deps,q)});
}

test('desktop checks a failed read through a different guarded reader once and delivers the observation',async()=>{
  const f=fixture([read,'Done.','The yield was 12 kg.'],{patch:{pipAdvice:'Prefer measurements.',pipSkills:'Approved source review'}});
  const r=await f.start();
  assert.deepEqual(f.tools,['read_article','read_page']);
  assert.deepEqual(f.work.filter(e=>e.kind!=='advised').slice(0,2).map(e=>e.kind),['review','recovery']);
  assert.equal(f.requests.at(-1).tool_choice,'none');
  assert.match(JSON.stringify(f.requests.at(-1)),/12 kg/);
  assert.match(r.answer,/12 kg/);
  assert.equal(r.trace.status,'completed');
  assert.match(f.requests[0].messages.at(-1).content,/Optional Pip lesson.*measurements[\s\S]+Optional Pip skill guidance.*source review/);
  assert.doesNotMatch(JSON.stringify(r.history),/measurements|source review|Unit host recovery|Done\./);
  assert.doesNotMatch(JSON.stringify(f.work),/12 kg|example.org|Extraction|measured|finding/);
});
test('a false second success, an empty reader or a switched target cannot close the task',async()=>{
  for(const result of [()=>{throw Error('timeout');},()=>JSON.stringify({url:tab,text:''}),()=>JSON.stringify({url:tab+'3',text:'Other page'})]){
    const f=fixture([read,'Done.','Done.'],{run:n=>{if(n==='read_article')throw Error('timeout');return result();}});
    const r=await f.start();
    assert.equal(r.trace.status,'incomplete');
    assert.equal(r.trace.pipVerified,false);
    assert.match(r.answer,/did not confirm/);
    assert.doesNotMatch(r.answer,/Done/);
    assert.equal(f.tools.length,2);
    assert.equal(f.work.at(-1).kind,'blocked');
  }
});

test('a learned reader switch shortens a later task, preserves the next tool turn, and retreats on regression',async()=>{
  const studio=new PipStudio({screen:()=>true});
  async function run({question,path,body,assist=true,extra=false,explicit=false}){
    const url='https://example.org/'+path,id='trial';
    const work=studio.begin({id,goal:question,slots:2,assist});
    const steps=[explicit?{...read,url}:read,{action:'read_page'},...(extra?[{action:'read_article'}]:[]),body||'No readable content.'];
    // The same scripted policy requests a second reader only when the
    // first reader failed and the host has not already fetched the text.
    const f=fixture(ctx=>{
      if(steps[0]?.action==='read_page'&&ctx.tools.includes('read_page'))steps.shift();
      return steps.shift();
    },{patch:{pipRecovery:work.recovery},onWork:e=>work.reflect(e),run:(name)=>{
      const ok=name!=='read_article'||f.tools.length>2;
      studio.action(id,ok,undefined,ok?'':'Timed out');
      if(!ok)throw Error('Extraction timed out');
      return JSON.stringify({url,text:body});
    }});
    f.url=url;
    const out=await f.start(question);
    work.trace(out.trace);
    await work.finish(out.trace.status);
    return {out,f};
  }
  for(const topic of ['art','design']){
    const train=await run({question:'Read this article on '+topic+'.',path:topic,body:'Doors open at noon.'});
    assert.equal(train.f.requests.length,3);
  }
  assert.deepEqual(studio.learner.reads,[1,1]);
  const query={question:'Compare the two delivery windows on the current website.',path:'calendar',body:'Tuesday 3 pm or Friday 5 pm.'};
  const control=await run({...query,assist:false}),learned=await run(query);
  for(const {f,out} of [control,learned]){
    assert.deepEqual(f.tools,['read_article','read_page']);
    assert.match(JSON.stringify(f.requests.at(-1)),/Friday 5 pm/);
    assert.equal(out.trace.status,'completed');
    assert.equal(out.trace.pipVerified,false);
  }
  assert.equal(control.f.requests.length,3);
  assert.equal(learned.f.requests.length,2);
  assert.equal(learned.f.requests.at(-1).tool_choice,'auto');
  assert.ok(learned.f.work.some(e=>e.kind==='recovery'));
  assert.equal((await run({...query,explicit:true})).f.requests.length,3);
  assert.equal((await run({...query,extra:true})).f.tools.length,3);
  const failed=await run({...query,body:''});
  assert.equal(failed.f.requests.length,2);
  assert.equal(failed.out.trace.status,'incomplete');
  assert.equal(studio.learner.reads.at(-1),-1);
  assert.equal((await run(query)).f.requests.length,3);
  assert.equal(studio.learner.summary().verified,0);
});
test('an off-menu batch at the read-only conclusion cannot dispatch any input',async()=>{
  const f=fixture([read,'Done.',[{action:'read_page'},{action:'click_control',expected_label:'Send',number:1}]]);
  const r=await f.start();
  assert.deepEqual(f.tools,['read_article','read_page']);
  assert.equal(r.trace.status,'incomplete');
  assert.match(r.answer,/discarded/);
});
test('an early miss stays bound to the failed tab and cannot be overwritten by a later pair',async()=>{
  const {create}=require('../unit-followthrough');
  const studio=new PipStudio({screen:()=>true}),run=studio.begin({id:'reader',goal,slots:2});
  const a={},b={};
  let active=a;
  const f=create({desktopTools:true,pipWork:run.reflect,pipRecovery:()=>true,cartTab:()=>active});
  const observe=(name,ok)=>f.observe(name,{},{
    ok,resultText:ok?proof():'timeout',actionPage:tab,tab:active,observedPage:ok
  });
  observe('read_page',true);
  active=b;
  observe('read_article',false);
  assert.ok(f.tryCheck({early:true,remaining:4,page:tab}));
  assert.equal(f.take(tab,[{function:{name:'browse'}}]).name,'read_page');
  observe('read_page',false);
  f.resume();
  active=a;
  observe('read_page',false);
  observe('read_article',true);
  const gap=()=>f.gap({answer:'12 kg',actions:[{name:'read_article',ok:true}],gate:{},visualQuestion:goal});
  assert.equal(gap()[1],'page_read');
  active=b;observe('read_page',true);
  assert.equal(gap(),undefined);
  await run.finish('completed');
  assert.deepEqual(studio.learner.reads,[-1]);
});
test('a previously used reader cannot be repeated for the same target or blocked content',()=>{
  const {create}=require('../unit-followthrough');
  for(const blocked of ['same','denied','switched']){
    const f=create({desktopTools:true,pipWork:()=>{},pipRecovery:()=>true});
    if(blocked==='same')f.observe('read_page',{},{ok:true,actionPage:tab,observedPage:true,resultText:proof()});
    f.observe('read_article',{},{ok:true,actionPage:tab,resultText:JSON.stringify({
      url:blocked==='switched'?tab+'/other':tab,text:'',access_denied:blocked==='denied'
    })});
    assert.ok(!f.tryCheck({early:true,remaining:4,page:tab}),blocked);
    assert.ok(!f.tryCheck({remaining:4,page:tab}),blocked);
  }
});
test('a permission denial or structured access refusal halts rechecks, auto capture and browser redirects',async()=>{
  for(const deny of [()=>{throw Error('Permission denied')},()=>JSON.stringify({url:tab,text:'',access_denied:true})]){
    const c=visualFixture([read,'I could not find the requested value.'],{pipRecovery:()=>true},deny);
    const out=await c.f.start();
    assert.equal(c.shots,0);
    assert.equal(out.trace.status,'incomplete');
    assert.equal(c.f.requests.length,2);
    assert.deepEqual(c.f.tools,['read_article']);
    assert.ok(!c.f.work.some(e=>e.kind==='recovery'));
  }
});
test('use a viable alternate read before a generic redirect and never repeat an unchanged redirect',async()=>{
  const missing='I could not find the requested value.';
  const f=fixture([read,missing,'The measured yield was 12 kg.']);
  const out=await f.start();
  assert.equal(out.trace.status,'completed');
  assert.deepEqual(f.tools,['read_article','read_page']);
  assert.equal(f.requests.at(-1).tool_choice,'none');
  assert.ok(!f.work.some(e=>e.code==='browser'));
  const g=fixture([read,{action:'read_page'},missing,missing],{run(){throw Error('Timed out')}});
  assert.equal((await g.start()).trace.status,'incomplete');
  assert.equal(g.work.filter(e=>e.kind==='recovery'&&e.code==='browser').length,1);
  assert.equal(g.requests.length,4);
});
function visualFixture(script,patch={},run=()=>{throw Error('Text extraction timed out');}){
  const image='data:image/png;base64,iVBORw0KGgo=';
  let pending=null;
  const c={id:{},shots:0,events:[],image};
  c.f=fixture(script,{run,patch:{
    cartTab:()=>c.id,
    event:(...v)=>c.events.push(v),
    observeControlMiss:async url=>{
      c.shots++;
      pending={data:image,url,automatic:true};
      return {width:480,height:320};
    },
    takePendingPageImage:()=>{const result=pending;pending=null;return result;},
    ...patch
  }});
  return c;
}
test('two failed public readers put one real image into the read-only conclusion',async()=>{
  const c=visualFixture([read,'Done.','The chart shows 12 kg.']);
  const result=await c.f.start();
  assert.deepEqual(c.f.tools,['read_article','read_page']);
  assert.equal(c.f.requests.length,3);
  assert.equal(c.shots,1);
  const body=c.f.requests.at(-1);
  assert.equal(body.tool_choice,'none');
  assert.equal(body.messages.at(-1).content[1].image_url.url,c.image);
  assert.ok(c.events.some(e=>String(e[1]).includes('model received')));
  assert.equal(result.trace.status,'completed'); // valid visual answer, never a successful text read
  assert.doesNotMatch(result.answer,/incomplete/i);
  assert.match(result.answer,/12 kg/);
  assert.ok(!JSON.stringify([result.history,c.events,c.f.work]).includes(c.image));
});
test('one visual answer never claims an unresolved action or unclear visual was successful',async()=>{
 for(const [request,answer] of [['Read the article and click the control.','The chart shows 12 kg.'],
  [goal,'I cannot see the label.'],[goal,'Done.']]){
  const c=visualFixture([read,'Done.',answer],{maxSteps:3});
  const result=await c.f.start(request);
  assert.equal(result.trace.status,'incomplete');
  assert.ok(!c.f.tools.includes('click_control'));
 }
});
test('an unavailable capture gets one last chance after a newer read on the same tab',async()=>{
  let pending;
  const c=visualFixture([read,'I cannot determine the result.','The graph shows 12 kg.'],{
    observeControlMiss:async url=>{
      if(++c.shots===1)return null;
      pending={data:c.image,url,automatic:true};
      return {width:480,height:320};
    },
    takePendingPageImage:()=>{const result=pending;pending=null;return result;}
  },()=>JSON.stringify({url:tab,text:''}));
  const out=await c.f.start();
  assert.deepEqual(c.f.tools,['read_article','read_page']);
  assert.equal(c.shots,2);
  assert.equal(c.f.requests.filter(r=>JSON.stringify(r).includes(c.image)).length,1);
  assert.match(out.answer,/12 kg/);
});
test('a last remaining turn can use pixels but cannot replay input or overrun the budget',async()=>{
  const c=visualFixture([read,{action:'click_control',expected_label:'Send',number:1}],{maxSteps:2});
  const result=await c.f.start();
  assert.equal(c.shots,1);
  assert.deepEqual(c.f.tools,['read_article']);
  assert.equal(c.f.requests.length,2);
  assert.ok(JSON.stringify(c.f.requests[1]).includes(c.image));
  assert.equal(c.f.requests[1].tool_choice,'none');
  assert.equal(result.trace.status,'incomplete');
});
test('a last view cannot sample a background tab, unrelated URL or restricted page',async()=>{
  for(const mode of ['explicit','protected','denied','optout','switched','rightless','billing','other','clear']){
    const args=mode==='explicit'?{...read,url:tab+'3'}:read;
    const c=visualFixture([args,'I cannot verify the final value.'],{
      maxSteps:2,vision:mode!=='rightless',paymentContext:()=>mode==='billing'?'embedded':''
    },()=>{
      if(mode==='switched')c.id={};
      if(mode==='other')return JSON.stringify({url:tab+'3',text:''});
      if(mode==='clear')return proof();
      throw Error(mode==='denied'?'Permission denied':'Text extraction timed out');
    });
    if(mode==='protected')c.f.url='https://example.org/account';
    await c.f.start(goal+(mode==='optout'?' No screenshots.':''));
    assert.equal(c.shots,0,mode);
    assert.ok(!JSON.stringify(c.f.requests).includes(c.image));
  }
});
test('replacing a tab at the same URL after capture invalidates the image before dispatch',async()=>{
  const c=visualFixture([read,'Done.','Not verified.'],{getLiveMetrics:()=>{
    if(c.shots)c.id={};
    return null;
  }});
  const result=await c.f.start();
  assert.equal(c.shots,1);
  assert.ok(!JSON.stringify(c.f.requests).includes(c.image));
  assert.equal(result.trace.status,'incomplete');
});
test('no retry after a hard boundary, user limit, private page, unavailable dependency or short budget',async()=>{
  for(const [error,task,patch,url] of [
    ['Permission declined'],['Protected page'],['A manual step is required'],['Driver not installed'],
    ['Site blocked'],['timeout',goal+' Ask me first.'],['timeout',goal,{maxSteps:3}],
    ['timeout',goal,{paymentContext:()=> 'checkout'}],['timeout',goal,{},'https://example.org/account']
  ]){
    const f=fixture([read,'Done.'],{patch,run(){throw Error(error);}});
    if(url)f.url=url;
    const r=await f.start(task);
    assert.equal(f.tools.length,1,error);
    assert.equal(r.trace.status,'incomplete',error);
    assert.equal(f.work.some(e=>e.kind==='recovery'),false);
  }
});
test('even a learned early read requires a live policy, same tab and unfiltered target',()=>{
  const {create}=require('../unit-followthrough');
  for(const block of ['fee','approval','url','query','private','stopped','tab','disabled','target','denied']){
    let active=true,tabId={};
    const work=[],actions=[{function:{name:'browse'}}];
    const page=block==='private'?'https://example.org/login':tab;
    const follow=create({desktopTools:true,pipWork:e=>work.push(e),pipRecovery:()=>active,cartTab:()=>tabId});
    const args=block==='url'?{url:tab}:block==='query'?{query:'notes'}:{};
    follow.observe('read_article',args,{ok:false,actionPage:page,tab:tabId,resultText:block==='denied'?'Permission denied':'timeout'});
    const hold=follow.reasonFor({payment:block==='fee',request:block==='approval'?'Ask me first.':'Read the page.'});
    const scheduled=follow.tryCheck({early:true,remaining:5,page,hold,steered:block==='stopped'});
    if(!['tab','disabled','target'].includes(block)){
      assert.equal(scheduled,false,block);continue;
    }
    assert.equal(scheduled,true,block);
    if(block==='disabled')active=false;
    if(block==='tab')tabId={};
    assert.equal(follow.take(block==='target'?page+'/different':page,actions),null,block);
    assert.ok(!work.some(e=>e.kind==='recovery'));
  }
});
test('the original target, stop and a superseding user direction are checked before dispatch',async()=>{
  for(const steer of [c=>{c.url=tab+'1';},c=>c.control.stop(),c=>c.control.nudge('Instead, tell me what a meter is.')]){
    const f=fixture([read,'Done.','A unit of length.'],{onWork(e,ctx){if(e.kind==='review')steer(ctx);}});
    const r=await f.start();
    assert.deepEqual(f.tools,['read_article']);
    assert.equal(r.trace.pipVerified,false);
    if(r.trace.status==='completed')assert.match(r.answer,/unit of length/);
  }
});
test('a different tab with the same URL cannot supply evidence for the original target',async()=>{
  let surface={};
  const f=fixture([read,'Done.'],{patch:{cartTab:()=>surface},onWork(e){if(e.kind==='review')surface={};}});
  const r=await f.start();
  assert.deepEqual(f.tools,['read_article']);
  assert.equal(r.trace.status,'incomplete');
  assert.match(r.answer,/target/);
});
test('an unfinished plan never silently becomes complete and a plan from another turn stays out',async()=>{
  const steps=[{title:'Review sources',status:'in_progress'}];
  const f=fixture([{tool:'evidence',action:'set_plan',steps},'Done.','Done.'],{run:()=>JSON.stringify({plan:steps})});
  const r=await f.start('Organize a report on pricing.');
  assert.equal(f.requests.length,3);
  assert.equal(r.trace.status,'incomplete');
  assert.match(r.answer,/unfinished plan step/);
  const g=fixture(['Hello.'],{patch:{profileJson:JSON.stringify({plan:steps})}});
  assert.equal((await g.start('Hi.')).trace.status,'completed');
  assert.equal(g.requests.length,1);
});
test('Pip stays out of chat-only turns and optional telemetry cannot break a turn',async()=>{
  const f=fixture(['Hello.'],{patch:{chatOnly:true,pipAdvice:'private hint'}});
  await f.start('Hi.');
  assert.doesNotMatch(JSON.stringify(f.requests),/private hint/);
  const g=fixture([read,'Done.','The yield was 12 kg.'],{onWork(){throw Error('not connected');}});
  assert.equal((await g.start()).trace.status,'completed');
});
test('a repeated stalled draft search changes to one direct read of the same draft',async()=>{
  const search={tool:'draft',action:'search',name:'outline.md',query:'budget'};
  const f=fixture([search,search,search,'The budget is 50.'],{run(name,args){
    if(name==='draft_search')throw Error('Search index failed');
    assert.equal(name,'draft_read');
    assert.deepEqual(args,{name:search.name});
    return JSON.stringify({name:args.name,version:5,text:'The budget is 50.'});
  }});
  const r=await f.start('Read the budget in my draft outline.md.');
  assert.deepEqual(f.tools,['draft_search','draft_search','draft_read']);
  assert.equal(f.work[0].reason,'stalled');
  assert.equal(r.trace.status,'completed');
  assert.equal(f.requests.at(-1).tool_choice,'none');
});
test('verified outcomes require a successful host comparison, not the word verified',async()=>{
  const call={tool:'sandbox',action:'calculate',steps:[{name:'total',expression:'17 * 19 + 3',unit:'1'}]};
  const f=fixture([call,'326'],{run:(_,args)=>JSON.stringify({rows:require('../quantity-worksheet').worksheet(args)})});
  const r=await f.start('Calculate 17 * 19 + 3. Use the worksheet to verify the result.');
  assert.equal(r.trace.pipVerified,true);
  assert.equal(f.work.at(-1).kind,'verified');
  const g=fixture(['Verified.']);
  assert.equal((await g.start('Say verified.')).trace.pipVerified,false);
  assert.equal(g.work.length,0);
});
test('an undelivered single draft gets one ordinary reviewed save, with no replay after a decline',async()=>{
  const name='outline.md';
  const draft={tool:'draft',action:'start_new',name,content:'A short report.'};
  const save={tool:'sandbox',action:'save_draft',path:name,version:1};
  for(const declined of [false,true]){
    const f=fixture([draft,'The outline is ready.',save,declined?'The save was declined.':'The file is saved.'],{
      run(tool,args){
        if(tool==='draft_start_new')return JSON.stringify({name,version:1,resumed:false});
        assert.equal(tool,'sandbox_save_draft');
        assert.equal(args.path,name);
        return declined?'The user declined. The file was not saved.':'Saved sandbox file: outline.md';
      }
    });
    const r=await f.start('Save a short outline as the file outline.md.');
    assert.equal(r.trace.status,declined?'incomplete':'completed');
    assert.deepEqual(f.tools,['draft_start_new','sandbox_save_draft']);
    assert.equal(f.requests.length,4);
  }
});
