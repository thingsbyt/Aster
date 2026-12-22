const test=require('node:test');const assert=require('node:assert/strict');const {matchSourceExcerpt,matchPageEvidence,RecentParallelSources,executeJsWithTimeout,readActivePageForEvidence}=require('../source-excerpt');
const {buildSystemPrompt,buildUnitSystemPrompt,formatLocalDate}=require('../system-prompt');
test('matches whitespace variations but stores exact text and offset from source',()=>{const source='Title\nThe result  was\n  measured carefully.\nEnd';const m=matchSourceExcerpt(source,'The result was measured carefully.');assert.equal(m.excerpt,'The result  was\n  measured carefully.');assert.equal(source.slice(m.offset,m.offset+m.excerpt.length),m.excerpt);});
test('rejects altered or fabricated text',()=>{assert.equal(matchSourceExcerpt('A bright star','A dark star'),null);assert.equal(matchSourceExcerpt('a b',''),null);});
test('handles Unicode including symbols and emoji',()=>{const source='Start 🌟\n  value is 10¹⁵ gauss.';assert.equal(matchSourceExcerpt(source,'🌟 value is 10¹⁵ gauss.').excerpt,'🌟\n  value is 10¹⁵ gauss.');});
test('RecentParallelSources matches excerpts from parallel reads with sectionHint preference, chat isolation, and clean clear',()=>{
 const cache=new RecentParallelSources({maxEntries:4});
 cache.record({url:'https://support.apple.com/en-us/122211',title:'Mac Studio (2025) - Tech Specs',text:'Apple M3 Ultra chip with 819GB/s memory bandwidth and 256GB unified memory option.',chatId:'chat-a'});
 cache.record({url:'https://www.apple.com/mac-studio/specs/',title:'Mac Studio - Technical Specifications',text:'Apple M5 Ultra chip with 1.2TB/s memory bandwidth configurable to 256GB or 512GB unified memory.',chatId:'chat-a'});
 cache.record({url:'https://other.example/page',title:'Other chat page',text:'Apple M3 Ultra chip with 819GB/s memory bandwidth in another chat.',chatId:'chat-b'});
 const hit=cache.findMatch('819GB/s memory bandwidth and 256GB unified memory',{chatId:'chat-a',sectionHint:'support.apple.com/en-us/122211'});
 assert.ok(hit);
 assert.equal(hit.page.url,'https://support.apple.com/en-us/122211');
 assert.equal(hit.page.title,'Mac Studio (2025) - Tech Specs');
 // Stitched ellipsis quotes must still be rejected so only verbatim excerpts save
 assert.equal(cache.findMatch('Apple M3 Ultra ... 256GB unified memory',{chatId:'chat-a'}),null);
 // Other chat's cache stays isolated
 assert.equal(cache.findMatch('1.2TB/s memory bandwidth',{chatId:'chat-b'}),null);
 cache.clear();
 assert.equal(cache.size(),0);
 assert.equal(cache.findMatch('819GB/s memory bandwidth',{chatId:'chat-a'}),null);
});
test('readActivePageForEvidence skips blank/unloaded tabs without calling executeJavaScript and executeJsWithTimeout aborts hung IPC',async()=>{
 let jsCalls=0;
 const blankWc={getURL:()=>'',isDestroyed:()=>false,executeJavaScript:async()=>{jsCalls++;return {};}};
 assert.equal(await readActivePageForEvidence(blankWc),null);
 assert.equal(jsCalls,0,'Blank tab must never invoke executeJavaScript');
 const aboutBlankWc={getURL:()=>'about:blank',isDestroyed:()=>false,executeJavaScript:async()=>{jsCalls++;return {};}};
 assert.equal(await readActivePageForEvidence(aboutBlankWc),null);
 assert.equal(jsCalls,0,'about:blank must never invoke executeJavaScript');
 const hungWc={getURL:()=>'https://example.com/slow',isDestroyed:()=>false,executeJavaScript:()=>new Promise(()=>{})};
 await assert.rejects(()=>executeJsWithTimeout(hungWc,'1+1',{timeoutMs:120,timeoutMessage:'Page timed out cleanly.'}),/Page timed out cleanly/);
});

test('matchPageEvidence matches visible control aria-labels without allowing cross-control fabrication',()=>{
 const page={
  url:'https://www.ticketmaster.com/event/2D0064FCA708BBA4',
  title:'Trans-Siberian Orchestra',
  text:'We\'re All In: Prices include fees (before taxes).\n113 Results',
  controlLabels:[
   'Open quantity filters, current quantity: 3 Tickets',
   'Select Standard Admission, section 301, row L, + Special Offers $59.10',
   'Select Standard Admission, section 303, row L $64.15'
  ]
 };
 const bodyHit=matchPageEvidence(page,'Prices include fees (before taxes)');
 assert.ok(bodyHit);
 assert.equal(bodyHit.sourceField,'body');
 const labelHit=matchPageEvidence(page,'Select Standard Admission, section 301, row L, + Special Offers $59.10');
 assert.ok(labelHit);
 assert.equal(labelHit.sourceField,'control_label');
 assert.equal(labelHit.excerpt,'Select Standard Admission, section 301, row L, + Special Offers $59.10');
 // Must NOT allow fabricating a hybrid quote spanning two separate controls or altered prices
 assert.equal(matchPageEvidence(page,'section 301, row L $64.15'),null);
 assert.equal(matchPageEvidence(page,'Special Offers $59.10 Select Standard Admission'),null);
});

test('system prompts include weekday with ISO date and instruct filtering past dates in snippets',()=>{
 const formatted=formatLocalDate(new Date('2026-12-07T17:00:00Z'));
 assert.match(formatted,/^[A-Za-z]+,\s+\d{4}-\d{2}-\d{2}$/);
 const legacy=buildSystemPrompt('{}');
 assert.match(legacy,/Local date: [A-Za-z]+, \d{4}-\d{2}-\d{2}\./);
 const unit=buildUnitSystemPrompt('{}');
 assert.match(unit,/Local date: [A-Za-z]+, \d{4}-\d{2}-\d{2}\./);
 assert.match(unit,/Skip already-past dates/i);
 assert.match(unit,/quote both verbatim/i);
});

test('matchSourceExcerpt normalizes Unicode dashes, curly quotes, and zero-width chars while preserving verbatim source offsets',()=>{
 const source='Apple 2024 MacBook Pro, 16\u2011core CPU, 40\u2011core GPU \u2014 \u201cSpace\u200b Black\u201d, Adorama\u2019s price $7,699.99';
 const hit=matchSourceExcerpt(source,'16-core CPU, 40-core GPU - "Space Black", Adorama\'s price $7,699.99');
 assert.ok(hit);
 assert.equal(hit.excerpt,'16\u2011core CPU, 40\u2011core GPU \u2014 \u201cSpace\u200b Black\u201d, Adorama\u2019s price $7,699.99');
 assert.equal(source.slice(hit.offset,hit.offset+hit.excerpt.length),hit.excerpt);
 assert.equal(matchSourceExcerpt(source,'16-core CPU, 40-core GPU - "Space Black", Adorama\'s price $5,699.99'),null);
});
test('RecentParallelSources matches verbatim page titles when an excerpt appears in the title returned by read_sources_together',()=>{
 const cache=new RecentParallelSources({maxEntries:4});
 cache.record({
  url:'https://www.amazon.com/dp/B0H4HYD6PX',
  title:'Amazon.com: Apple 16\u2011Inch MacBook Pro Laptop Early 2026 with M5 Max Chip, 128GB Unified Memory : Electronics',
  text:'In Stock. Ships from and sold by Adorama. Price: $7,699.99',
  chatId:'chat-amz'
 });
 const hit=cache.findMatch('Apple 16-Inch MacBook Pro Laptop Early 2026 with M5 Max Chip, 128GB Unified Memory',{chatId:'chat-amz'});
 assert.ok(hit);
 assert.equal(hit.page.url,'https://www.amazon.com/dp/B0H4HYD6PX');
 assert.match(hit.match.excerpt,/128GB Unified Memory/);
});

test('Shakedown Fix #9: RecentParallelSources merge preserves SPA modal/post-click text, paged chunks, and safe controlLabels after closing panel or navigating away',()=>{
 const fs=require('node:fs');
 const path=require('node:path');
 const {clipFromPage}=require('../evidence-log');
 const cache=new RecentParallelSources({maxEntries:8,maxTextChars:20000});
 const tsoUrl='https://www.ticketmaster.com/event/2D0064FCA708BBA4';
 const underoathUrl='https://www.ticketmaster.com/event/2D0064C8BE598801';

 // 1. Initial load (qty 2)
 cache.record({
  url:tsoUrl,
  title:'Trans-Siberian Orchestra | Ticketmaster',
  text:'We\'re All In: Prices include fees (before taxes). Sec 303 Row K $52.36',
  controlLabels:['Open quantity filters, current quantity: 2 Tickets'],
  chatId:'chat-tm',
  merge:true
 });
 // 2. After clicking qty=3 and opening Ticket Selection panel
 cache.record({
  url:tsoUrl,
  title:'Trans-Siberian Orchestra | Ticketmaster',
  text:'Ticket Selection: Section 328, Row H. You\'ll get 3 tickets together in this row. Subtotal $177.30 = Face Value $134.10 + Service Fee $43.20.',
  controlLabels:[
   'Open quantity filters, current quantity: 3 Tickets',
   'Select Standard Admission, section 328, row H $59.10',
   'Enter credit card number',
   'CVV security code'
  ],
  chatId:'chat-tm',
  merge:true
 });
 // 3. After clicking Close Ticket Selection panel (modal closes, main list returns)
 cache.record({
  url:tsoUrl,
  title:'Trans-Siberian Orchestra | Ticketmaster',
  text:'89 Results. Lowest Price. Sec 328 Row H $59.10 Standard Admission.',
  controlLabels:['Open quantity filters, current quantity: 3 Tickets'],
  chatId:'chat-tm',
  merge:true
 });
 // 4. After navigating to a second event
 cache.record({
  url:underoathUrl,
  title:'Underoath | Ticketmaster',
  text:'GENERAL ADMISSION Verified Resale Ticket $140.79',
  controlLabels:['Quantity: 3 Tickets'],
  chatId:'chat-tm',
  merge:true
 });

 // Cached TSO entry must still match BOTH the closed panel text AND the post-click control labels
 const cachedList=cache.listForChat({chatId:'chat-tm',url:tsoUrl});
 assert.equal(cachedList[0].url,tsoUrl);
 const panelClip=clipFromPage(cachedList[0],{contains:'You\'ll get 3 tickets together in this row'});
 assert.ok(panelClip&&panelClip.excerpt,/must preserve Ticket Selection modal text after closing panel/);
 assert.match(panelClip.excerpt,/Face Value \$134\.10 \+ Service Fee \$43\.20/);

 const labelClip=clipFromPage(cachedList[0],{contains:'Select Standard Admission, section 328, row H $59.10'});
 assert.ok(labelClip&&labelClip.excerpt);
 assert.equal(labelClip.sourceField,'control_label');

 const directFind=cache.findMatch('Open quantity filters, current quantity: 3 Tickets',{chatId:'chat-tm',url:tsoUrl});
 assert.ok(directFind);
 assert.equal(directFind.page.url,tsoUrl);

 // Sensitive control labels must never be cached
 assert.equal(cachedList[0].controlLabels.some(l=>/credit card|cvv/i.test(l)),false);

 // Verify main.js merges snapshots + controlLabels without restricting to offset===0
 const mainSrc=fs.readFileSync(path.join(__dirname,'..','main.js'),'utf8');
 assert.match(mainSrc,/recentParallelSources\.record\(\{url:page\.url,title:page\.title\|\|'',text:page\.text\|\|'',controlLabels:snapshotControlLabels,chatId:activeChatId,merge:true\}\)/);
 assert.doesNotMatch(mainSrc,/if\(offset===0&&page\.url&&page\.text/);
});
