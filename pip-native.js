(function(root){
'use strict';
// Native control experiment. Answer labels come from the browser itself.
// The learner sees only shuffled observations and a bounded expression search.
const A=root.PipAnalogies;
function drawSeed(){return 1+crypto.getRandomValues(new Uint32Array(1))[0]%2147483646;}
function generate(seed){
 let x=seed;
 return n=>{x=Math.imul(x,1664525)+1013904223|0;return Math.floor((x>>>0)/4294967296*n);};
}
function observations(count,next,read){
 const records=[],keys=new Set();
 for(let i=0;i<1000&&records.length<count;i++){
  const xs=next(),key=xs.join(',');
  if(keys.has(key))continue;
  keys.add(key);records.push([...xs,read(xs)]);
 }
 if(records.length!==count)throw Error('Could not collect distinct observations.');
 return records;
}
function scroll(node,child,down,[start,distance,edge]){
 const origin=down?0:edge;
 child.style.height=(node.clientHeight+(down?edge:start-edge+500))+'px';
 node.scrollTop=start-origin;
 if(node.scrollTop!==start-origin)throw Error('Scroll area unavailable. Use the default page zoom.');
 node.scrollBy({top:down?distance:-distance,behavior:'instant'});
 return node.scrollTop+origin;
}
function spin(node,up,[start,count,stride,bound]){
 node.type='number';node.min=String(up?start:bound);node.max=String(up?bound:start);
 node.step=String(stride);node.value=String(start);
 if(up)node.stepUp(count);else node.stepDown(count);
 return node.valueAsNumber;
}
function teach(node,child,seed,memory=A.empty()){
 const draw=generate(seed);
 const study=[];
 for(const down of [true,false]){
  const rows=observations(42,()=>{
   const edge=1+draw(320),delta=1+draw(260),amount=1+draw(360);
   return [down?delta:edge+delta,amount,down?edge+delta:edge];
  },xs=>scroll(node,child,down,xs));
  const model=A.solve(memory,rows.slice(0,24));
  const exam=rows.slice(24);
  const checked=A.verify(model,exam);
  const before=memory.rules.length;
  memory=A.retain(memory,model,exam);
  study.push({down,checked,added:memory.rules.length-before,formula:checked?A.run(model.rule,null,true):null,example:rows[0]});
 }
 return {memory,study};
}
function challenge(memory,seed,baseBudget=4000){
 const draw=generate(seed),up=draw(2)===1,node=document.createElement('input');
 const order=[0,1,2,3];
 for(let i=3;i>0;i--){const j=draw(i+1);[order[i],order[j]]=[order[j],order[i]];}
 function row(){
  const step=1+draw(14),n=1+draw(26),extent=1+draw(24),base=1+draw(80);
  return [up?base:base+step*extent,n,step,up?base+step*extent:base];
 }
 const encode=xs=>order.map(i=>xs[i]);
 const records=observations(44,row,xs=>spin(node,up,xs));
 const rows=records.map(r=>[...encode(r),r.at(-1)]);
 const fit=rows.slice(0,26),exam=rows.slice(26);
 const solve=m=>{
  const model=A.solve(m,fit,baseBudget);
  return {model,pass:A.verify(model,exam),formula:model.rule?A.run(model.rule,null,true):null,
   matched:exam.filter(r=>A.near(A.predict(model,r.slice(0,-1)),r.at(-1))).length};
 };
 const fresh=solve(A.empty()),prior=memory.rules.length?solve(memory):fresh;
 let input;
 do{input=row();}while(records.some(r=>input.every((x,i)=>r[i]===x)));
 const predict=t=>t.pass?A.predict(t.model,encode(input)):null;
 const a=predict(fresh),b=predict(prior);
 // Do not operate the last control until the caller has the two predictions.
 return {up,input,order,a,b,fresh,prior,check:element=>spin(element,up,input)};
}
function mount(container){
 const box=(p,tag,cls,text)=>{
  const el=document.createElement(tag);el.className='pn-'+cls;
  if(text!=null)el.textContent=text;p.append(el);return el;
 };
 const wrap=box(container,'section','lab');
 const tag=box(wrap,'div','tag','PIP   /   BROWSER EXPERIMENT');
 box(wrap,'h2','title','From scrolling to counting');
 box(wrap,'p','info','Pip studies a scroll area, then predicts what a number field will do. A fresh copy gets the same examples from the number field and the same search budget.');
 const stage=box(wrap,'div','stage');
 const col=box(stage,'div','col');
 box(col,'div','caption','01   /   Learn from scrolling');
 const sc=box(col,'div','scroll'),child=box(sc,'div','ticks');
 sc.setAttribute('aria-hidden','true');
 const rule=box(col,'p','detail','Two directions. No formula supplied.');
 const c2=box(stage,'div','col');box(c2,'div','caption','02   /   Predict a new control');
 const live=box(c2,'input','number');live.type='number';live.readOnly=true;live.setAttribute('aria-label','Actual browser control');
 live.placeholder='?';
 const operation=box(c2,'p','detail','The actual result stays hidden until you check.');
 const scoreboard=box(wrap,'div','scores');
 const score=(label,key)=>{
  const card=box(scoreboard,'div','point '+key);
  box(card,'span','metric',label);
  return box(card,'strong','result','?');
 };
 const left=score('Fresh copy','pn-cold'),right=score('With memory','pn-warm'),actual=score('Browser','pn-real');
 const status=box(wrap,'p','detail','This experiment starts with two empty copies. It leaves your saved Pip untouched.');
 status.setAttribute('role','status');
 const actions=box(wrap,'div','actions');
 const one=box(actions,'button','run','Make predictions'),many=box(actions,'button','more','Run 64 trials');
 const details=box(wrap,'details','details');box(details,'summary','summary','Inspect the experiment');
 const record=box(details,'p','detail','Press Make predictions to see the learned rules and the shuffled input order.');
 box(details,'p','detail','Each direction has 24 examples and 18 independent checks. After scrolling, both copies see 26 examples of a native number field with a variable step, a step count and a limit. The search can try up to 4,000 formulas per copy. All 18 new checks must pass before a final prediction. A dash means no prediction.');
 box(details,'p','detail','The browser supplies observed values through scrollBy, stepUp and stepDown. The controls have related limits by design. The solver has arithmetic, minimum and maximum operations. A larger search may also solve the task from scratch.');
 const show=n=>n===null?'-':String(n);
 let t,busy=false;
 function display(study,item){
  t=item;
  const [start,n,step,edge]=t.input;
  live.value=String(start);
  const fmt=v=>v.formula||'no supported rule';
  rule.textContent=study.filter(r=>r.checked).length+' of 2 scroll rules verified. '+study.map(fmt).join(' / ');
  operation.textContent='Start at '+start+'. Move '+(t.up?'up':'down')+' '+n+' times by '+step+'. '+(t.up?'Maximum ':'Minimum ')+edge+'.';
  left.textContent=show(t.a);right.textContent=show(t.b);actual.textContent='?';
  record.textContent='Scroll inputs A, B and C mean position, distance and boundary. For the new control, '+
   t.order.map((k,i)=>'ABCD'[i]+' = '+['start','count','step','boundary'][k]).join(', ')+'. Fresh copy / '+fmt(t.fresh)+' ('+t.fresh.matched+'/18). With memory / '+fmt(t.prior)+' ('+t.prior.matched+'/18).';
 }
 function fail(e){t=null;status.textContent='Could not verify this run. '+e.message;one.textContent='Try again';}
 one.onclick=()=>{
  if(busy)return;
  try{
   if(!t){
    const trained=teach(sc,child,drawSeed());
    display(trained.study,challenge(trained.memory,drawSeed()));
    status.textContent='Predictions locked. Check them against the number field above.';
    one.textContent='Check the result';
   }else{
    const v=t.check(live);actual.textContent=String(v);
    status.textContent=t.b===v?(t.a===v?'Both got it right.':'Pip with memory got it right. The fresh copy missed.'):(t.a===v?'The fresh copy won this one.':'Neither copy got it right.');
    t=null;one.textContent='Try another';
   }
  }catch(e){fail(e);}
 };
 many.onclick=async()=>{
  if(busy){busy=false;return;}
  busy=true;one.disabled=true;many.textContent='Stop';t=null;
  let a=0,b=0,big=0,bad=0,done=0,won=0,lost=0;
  try{
   while(busy&&done<64&&wrap.isConnected&&!wrap.closest('[hidden]')){
    const studySeed=3843899+(done+1)*1991,targetSeed=6257121+(done+1)*19777;
    const trained=teach(sc,child,studySeed);
    display(trained.study,challenge(trained.memory,targetSeed));
    const stronger=challenge(A.empty(),targetSeed,24000);
    const v=t.check(live);actual.textContent=String(v);
    a+=+(t.a===v);b+=+(t.b===v);big+=+(stronger.a===v);
    if(t.b===v&&t.a!==v)won++;if(t.a===v&&t.b!==v)lost++;
    if((t.a!==null&&t.a!==v)||(t.b!==null&&t.b!==v))bad++;
    done++;t=null;
    status.textContent=done+' trials. With memory '+b+' correct. Fresh '+a+'. Fresh with 6x the search budget '+big+'. Memory helped '+won+' times and hurt '+lost+' times. Wrong predictions in '+bad+' matched trials.';
    await new Promise(resolve=>setTimeout(resolve,15));
   }
  }catch(e){fail(e);}finally{
   busy=false;t=null;one.disabled=false;one.textContent='Make predictions';many.textContent='Run 64 trials';
  }
 };
}
root.PipNative={teach,challenge,drawSeed,mount};
})(globalThis);
