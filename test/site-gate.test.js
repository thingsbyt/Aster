const test=require('node:test');const assert=require('node:assert/strict');const {SiteGate,tabWindowOpenTarget}=require('../site-gate');
const {webUrl}=require('../policy');
function publicUrl(raw){const r=webUrl(raw),h=new URL(r).hostname.toLowerCase();if(h==='localhost'||h.startsWith('127.')||h.startsWith('10.')||h.startsWith('192.168.'))throw new Error('blocked');return r;}
function fixture(answer=true){const domains=[],prompts=[];const gate=new SiteGate({list:()=>domains,add:async d=>domains.push(d),ask:async(d,u)=>{prompts.push({d,u});return answer;}});return {gate,domains,prompts};}
test('unlisted navigation requires approval and becomes listed only after acceptance',async()=>{const {gate,domains,prompts}=fixture();assert.equal(await gate.decide({url:'https://example.com/',resourceType:'mainFrame'}),true);assert.deepEqual(domains,['example.com']);assert.equal(await gate.decide({url:'https://www.example.com/x',resourceType:'mainFrame'}),true);assert.equal(prompts.length,1);assert.equal(await gate.decide({url:'https://sub.example.com/',resourceType:'script'}),false);});
test('unapproved background requests are blocked without prompts',async()=>{const {gate,prompts}=fixture();for(const type of ['script','image','xhr','font','other'])assert.equal(await gate.decide({url:'https://tracker.example/',resourceType:type}),false);assert.equal(prompts.length,0);});
test('denial blocks future attempts and never adds a domain',async()=>{const {gate,domains,prompts}=fixture(false);assert.equal(await gate.decide({url:'https://example.com/',resourceType:'mainFrame'}),false);assert.equal(await gate.decide({url:'https://example.com/again',resourceType:'subFrame'}),false);assert.deepEqual(domains,[]);assert.equal(prompts.length,1);gate.clearDenial('example.com');assert.equal(await gate.decide({url:'https://example.com/',resourceType:'mainFrame'}),false);assert.equal(prompts.length,2);});
test('concurrent agents share one approval, and stopping cannot add a site',async()=>{const {gate,domains,prompts}=fixture();const [a,b]=await Promise.all([gate.authorize('https://example.com/a'),gate.authorize('https://example.com/b')]);assert.equal(a,true);assert.equal(b,true);assert.equal(prompts.length,1);const abort=new AbortController();abort.abort();assert.equal(await gate.authorize('https://other.example/',abort.signal),false);assert.deepEqual(domains,['example.com']);});
test('a redirect to a different domain requires a separate decision',async()=>{const {gate,domains,prompts}=fixture();await gate.authorize('https://a.example/');await gate.authorize('https://b.example/');assert.deepEqual(domains,['a.example','b.example']);assert.equal(prompts.length,2);});
test('approved pages can load supporting domains without approving those domains as sites',async()=>{const {gate,domains,prompts}=fixture();domains.push('reddit.com');assert.equal(await gate.decide({url:'https://redditstatic.com/style.css',resourceType:'stylesheet',initiatorOrigin:'https://www.reddit.com'}),true);assert.equal(await gate.decide({url:'https://i.redd.it/image.png',resourceType:'image',webContents:{getURL:()=> 'https://www.reddit.com/r/test'}}),true);assert.equal(domains.includes('redditstatic.com'),false);assert.equal(prompts.length,0);assert.equal(await gate.decide({url:'https://redditstatic.com/',resourceType:'mainFrame',initiatorOrigin:'https://www.reddit.com'}),true);assert.equal(prompts.length,1);});
test('unapproved or unidentified pages cannot grant background requests',async()=>{const {gate,domains}=fixture();domains.push('reddit.com');assert.equal(await gate.decide({url:'https://cdn.example/a.js',resourceType:'script',webContents:{getURL:()=> 'https://unapproved.example/'},initiatorOrigin:'https://reddit.com'}),false);assert.equal(await gate.decide({url:'https://cdn.example/a.js',resourceType:'script'}),false);});
test('blocking new sites lasts until changed while approved sites remain available',async()=>{const {gate,domains,prompts}=fixture();domains.push('reddit.com');gate.setBlockNewSites(true);assert.equal(await gate.authorize('https://reddit.com/'),true);for(const url of ['https://example.com/','https://other.example/'])assert.equal(await gate.authorize(url),false);assert.equal(prompts.length,0);gate.setBlockNewSites(false);assert.equal(await gate.authorize('https://example.com/'),true);assert.equal(prompts.length,1);});
test('a task scope blocks other approved sites while preserving needed supporting resources',async()=>{const {gate,domains,prompts}=fixture();domains.push('reddit.com','example.com');gate.setTaskScope(['reddit.com']);assert.equal(await gate.decide({url:'https://example.com/',resourceType:'mainFrame'}),false);assert.equal(await gate.decide({url:'https://reddit.com/',resourceType:'mainFrame'}),true);assert.equal(await gate.decide({url:'https://redditstatic.com/a.css',resourceType:'stylesheet',initiatorOrigin:'https://reddit.com'}),true);assert.equal(await gate.decide({url:'https://example.com/a.css',resourceType:'stylesheet',initiatorOrigin:'https://example.com'}),false);assert.equal(prompts.length,0);gate.setTaskScope(null);assert.equal(await gate.authorize('https://example.com/'),true);});
test('blocking new sites while a prompt is pending cannot approve it',async()=>{let respond;const domains=[];const gate=new SiteGate({list:()=>domains,add:async d=>domains.push(d),ask:()=>new Promise(r=>respond=r)});const pending=gate.authorize('https://example.com/');while(!respond)await new Promise(r=>setImmediate(r));gate.setBlockNewSites(true);respond(true);assert.equal(await pending,false);assert.deepEqual(domains,[]);});
test('an explicit no-login rule blocks authentication pages even on approved sites',async()=>{const {gate,domains}=fixture();domains.push('reddit.com');gate.setBlockAuth(true);assert.equal(await gate.authorize('https://www.reddit.com/login/'),false);assert.equal(await gate.authorize('https://www.reddit.com/r/local/'),true);gate.setBlockAuth(false);assert.equal(await gate.authorize('https://www.reddit.com/login/'),true);});
test('embedded domains never prompt; later direct visits still require approval',async()=>{
 const {gate,domains,prompts}=fixture();domains.push('reader.example');
 for(let i=0;i<25;i++)assert.equal(await gate.decide({resourceType:'subFrame',url:'https://ad'+i+'.example/',initiatorOrigin:'https://reader.example'}),false);
 assert.equal(prompts.length,0);
 const url='https://video.example/player';
 assert.equal(await gate.decide({resourceType:'mainFrame',url}),true);
 assert.equal(await gate.decide({resourceType:'subFrame',url}),true);
 assert.equal(prompts.length,1);
 gate.setTaskScope(['reader.example']);assert.equal(await gate.decide({resourceType:'subFrame',url}),false);
});
test('blocking a site also blocks its supporting requests from approved pages',async()=>{
 const {gate,domains,prompts}=fixture(false);domains.push('reader.example');
 const url='https://ad.example/pixel';
 assert.equal(await gate.authorize(url),false);
 assert.equal(await gate.decide({resourceType:'image',url,initiatorOrigin:'https://reader.example'}),false);
 assert.equal(prompts.length,1);
});
test('tabWindowOpenTarget navigates in-tab only for already-approved in-scope non-auth public URLs',()=>{
 const {gate,domains}=fixture();
 domains.push('amazon.com');
 const ok=tabWindowOpenTarget('https://www.amazon.com/dp/B0H4HYD6PX',gate,publicUrl);
 assert.deepEqual(ok,{action:'deny',navigateUrl:'https://www.amazon.com/dp/B0H4HYD6PX'});
 // Unapproved, non-public, auth-denied, or out-of-scope targets are strictly denied without navigating
 assert.deepEqual(tabWindowOpenTarget('https://unapproved.example/item',gate,publicUrl),{action:'deny',navigateUrl:null});
 assert.deepEqual(tabWindowOpenTarget('javascript:alert(1)',gate,publicUrl),{action:'deny',navigateUrl:null});
 assert.deepEqual(tabWindowOpenTarget('http://127.0.0.1:8080/',gate,publicUrl),{action:'deny',navigateUrl:null});
 gate.setBlockAuth(true);
 assert.deepEqual(tabWindowOpenTarget('https://www.amazon.com/signin',gate,publicUrl),{action:'deny',navigateUrl:null});
 gate.setBlockAuth(false);
 gate.setTaskScope(['example.com']);
 assert.deepEqual(tabWindowOpenTarget('https://www.amazon.com/dp/B0H4HYD6PX',gate,publicUrl),{action:'deny',navigateUrl:null});
});
