'use strict';
// Optional browser test. Set PLAYWRIGHT_MODULE and CHROMIUM_BINARY if needed.
const pw=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const path=require('node:path');
(async()=>{
 const b=await pw.chromium.launch({headless:true,executablePath:process.env.CHROMIUM_BINARY||undefined});
 try{
 const page=await b.newPage();
 await page.route(/^https?:/,r=>r.abort());
 for(const f of ['pip-world','pip-transfer','pip-lesson'])await page.addScriptTag({path:path.resolve(__dirname,'..',f+'.js')});
 const scores=await page.evaluate(()=>{
const World=PipWorld.World,ops=['a','b','c'];
const key=(i,v)=>'p'+i+'_'+Number(v);
const parseKey=s=>s.slice(1).split('_').map(Number);
const draw=n=>Math.floor(n*crypto.getRandomValues(new Uint32Array(1))[0]/4294967296);
const permute=arr=>{let z=arr.slice();for(let i=z.length-1;i>0;i--){const k=draw(i+1);[z[i],z[k]]=[z[k],z[i]]}return z;};
const allStates=n=>Array.from({length:n*2},(_,i)=>key(Math.floor(i/2),i%2));
const commands=['prev','next','switch'];
function buttons(box,order,actions,labels){
 return order.map(k=>{const b=add(box,'button',labels[k]);b.onclick=actions[k];return b;});
}
function calendar(order,start){
 const root=document.createElement('div'),day=add(root,'select'),info=add(root,'details');
 for(const x of ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'])add(day,'option',x);
 add(info,'summary','Agenda');add(info,'p','Show appointments');
 const [i,v]=parseKey(start);day.selectedIndex=i;info.open=!!v;
 const btns=buttons(root,order,{prev(){if(day.selectedIndex>0)day.selectedIndex--},next(){if(day.selectedIndex<day.length-1)day.selectedIndex++},switch(){info.open=!info.open}},{prev:'Yesterday',next:'Tomorrow',switch:'Details'});
 return {read:()=>key(day.selectedIndex,info.open),click:a=>btns[ops.indexOf(a)].click()};
}
function documentViewer(order,n,mode,root=document.createElement('div')){
 root.replaceChildren();
 const head=add(root,'div',null,'spread'),folio=add(head,'span',null,'quiet'),zoom=add(head,'span',null,'quiet');
 const page=add(root,'div',null,'page'),title=add(page,'h3'),content=add(page,'p',null,'mini'),controls=add(root,'div',null,'flex');
 const snippets=Array.from({length:n},(_,i)=>'Excerpt '+i+'\nSample page of reference material.');
 const labels={prev:'Previous',next:'Next',switch:'Zoom'};
 let pos=1,large=false;
 function render(){
  folio.textContent='Page '+pos+' of '+n;zoom.textContent=large?'Zoomed in':'Normal size';
  page.dataset.large=String(large);content.style.fontSize=large?'0.84em':'0.82em';
  const [h,t]=snippets[pos-1].split('\n');title.textContent=h.split(' / ')[0];content.textContent=t.split('. ').slice(-2).join('. ');page.scrollTop=0;
 }
 const btns=buttons(controls,order,{prev(){pos=Math.max(pos-1,1);render()},next(){pos=Math.min(pos+1,n);render()},switch(){large=!large;if(mode==='reset')pos=1;render()}},labels);
 render();
 return {
  read:()=>key(+folio.textContent.split(' ')[1]-1,page.dataset.large==='true'),
  reset:s=>{const [i,v]=parseKey(s);pos=i+1;large=!!v;render();btns.forEach(b=>b.classList.remove('current'))},
  click:a=>btns[ops.indexOf(a)].click(),buttons:btns,names:order.map(k=>labels[k])
 };
}
function practice(order){
 const original=new World('session',ops),board=original.fork(),clones=Array.from({length:3},()=>original.fork());
 const starts=permute(allStates(7)).slice(0,3);
 const apps=starts.map(s=>calendar(order,s));let moves=0,overlap=0,rounds=0;
 while(rounds++<100&&board.edges.size<42){
  const states=apps.map(h=>h.read()),jobs=board.assign(states,draw),reports=[];
  for(const [i,h] of apps.entries()){
   const a=jobs[i]?.via;if(!a)continue;
   const s=states[i];h.click(a);moves++;const t=h.read();
   if(board.predict(s,a)===undefined&&reports.some(x=>x[0]===s&&x[1]===a))overlap++;
   clones[i].observe(s,a,t);reports.push([s,a,t]);
  }
  if(!reports.length)break;
  for(const r of reports)board.observe(...r);
 }
 return {map:original.unite(clones),moves,overlap};
}

 function add(p,tag,s,cls){const a=document.createElement(tag);if(s!=null)a.textContent=s;if(cls)a.className=cls;p.append(a);return a;}
 const scores={};
 for(const mode of ['normal','long','reset']){
  const s=scores[mode]={rounds:20,n:0,base:0,after:0,extra:0,lost:0,active:0,withdrawn:0,abstained:0};
  for(let i=0;i<s.rounds;i++){
   const count=mode==='long'?9:7,source=practice(permute(commands)),view=documentViewer(permute(commands),count,mode);
   // Independently blind both interfaces, including state and action ordering.
   const names=(states,prefix)=>{
    const to=new Map(permute(states).map((x,j)=>[x,prefix+j]));
    return {to:s=>to.get(s),from:id=>[...to].find(([,k])=>k===id)[0]};
   };
   const left=names(allStates(7),'r'),right=names(allStates(count),'v'),keys=names(ops,'z'),keys2=names(ops,'f');
   const past=new World('prior',permute(ops.map(keys.to)));
   for(const [a,k,c] of permute(source.map.snapshot().rows))past.observe(left.to(a),keys.to(k),left.to(c));
   const states=permute(allStates(count).map(right.to));
   const host={start:states[0],buttons:permute(ops.map(keys2.to)),read:(s,a)=>{
    view.reset(right.from(s));view.click(keys2.from(a));return right.to(view.read());
   }};
   const trial=PipLesson.train([past],host,draw,18);
   const goals=states.flatMap(a=>states.filter(c=>c!==a).map(b=>[a,b]));
   const r=PipLesson.exam(trial,host,goals).report;
   s.n+=r.total;s.base+=r.base;s.after+=r.withMap;s.extra+=r.extra;s.lost+=r.lost;
   s.active+=+(r.status==='active');s.withdrawn+=+(r.status==='withdrawn');s.abstained+=+(r.status==='abstained'||r.status==='rejected');
  }
 }
 return scores;
 });
 console.log(JSON.stringify(scores,null,2));
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
