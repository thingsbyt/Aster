const test=require('node:test');const assert=require('node:assert/strict');const {tokenizeMessage,safeWebAddress,tokenizeInline,parseMarkdownBlocks}=require('../message-content');
test('links, images, and bare URLs are recognized without including sentence punctuation',()=>{const t=tokenizeMessage('See [the paper](https://example.com/paper) and https://example.com/more. ![diagram](https://example.com/a.png)');assert.deepEqual(t.filter(x=>x.type!=='text').map(x=>[x.type,x.text,x.url]),[['link','the paper','https://example.com/paper'],['link','https://example.com/more','https://example.com/more'],['image','diagram','https://example.com/a.png']]);assert.equal(t.filter(x=>x.type==='text').map(x=>x.text).join(''),'See  and . ');});
test('does not activate URLs in code, embedded markup, or unsafe protocols',()=>{const t=tokenizeMessage('`https://example.com/` ```\nhttps://example.com/code\n``` [bad](javascript:alert(1)) <img src=x onerror=alert(1)>');assert.equal(t.filter(x=>x.type!=='text').length,0);assert.equal(safeWebAddress('file:///secret'),null);assert.equal(safeWebAddress('https://user:pass@example.com'),null);});
test('trailing parentheses balance and text is preserved',()=>{const t=tokenizeMessage('See https://example.com/wiki/Foo_(bar).');assert.equal(t.find(x=>x.type==='link').url,'https://example.com/wiki/Foo_(bar)');assert.equal(t.at(-1).text,'.');});

test('markdown links can contain balanced parentheses',()=>{const t=tokenizeMessage('[Topic](https://example.com/wiki/Foo_(bar))');assert.equal(t[0].url,'https://example.com/wiki/Foo_(bar)');});

test('parseMarkdownBlocks parses GFM tables, alignments, escaped pipes, and code pipes safely',()=>{
  const md=[
    '## Laptop Comparison',
    '',
    '| Model | RAM | Price | Notes |',
    '| :--- | :---: | ---: | --- |',
    '| **[ThinkPad P16](https://example.com/p16)** | 128 GB | $3,299 | Uses `a|b` and A\\|B |',
    '| Studio 16 | 128 GB | $2,899 | Verified |'
  ].join('\n');
  const blocks=parseMarkdownBlocks(md);
  assert.equal(blocks.length,2);
  assert.deepEqual(blocks[0],{type:'heading',level:2,text:'Laptop Comparison'});
  assert.equal(blocks[1].type,'table');
  assert.deepEqual(blocks[1].headers,['Model','RAM','Price','Notes']);
  assert.deepEqual(blocks[1].alignments,['left','center','right',null]);
  assert.equal(blocks[1].rows.length,2);
  assert.equal(blocks[1].rows[0][3],'Uses `a|b` and A|B');
  const cellTokens=tokenizeInline(blocks[1].rows[0][0]);
  assert.equal(cellTokens[0].type,'strong');
  assert.equal(cellTokens[0].children[0].type,'link');
  assert.equal(cellTokens[0].children[0].url,'https://example.com/p16');
});

test('parseMarkdownBlocks parses headings, lists, blockquotes, fenced code, and horizontal rules',()=>{
  const md=[
    '# Summary',
    '',
    '> Key takeaway',
    '> - Nested note',
    '',
    '1. First item',
    '2. Second item',
    '',
    '- Bullet A',
    '- Bullet B',
    '',
    '---',
    '',
    '```csv',
    'model,price',
    'ThinkPad,3299',
    '```'
  ].join('\n');
  const blocks=parseMarkdownBlocks(md);
  assert.deepEqual(blocks.map(b=>b.type),['heading','blockquote','list','list','hr','code']);
  assert.equal(blocks[1].blocks.length,2);
  assert.equal(blocks[1].blocks[1].type,'list');
  assert.equal(blocks[2].ordered,true);
  assert.deepEqual(blocks[2].items,['First item','Second item']);
  assert.equal(blocks[3].ordered,false);
  assert.equal(blocks[5].lang,'csv');
  assert.equal(blocks[5].text,'model,price\nThinkPad,3299');
});

test('tokenizeInline protects snake_case identifiers, code spans, and rejects raw HTML and unsafe protocols',()=>{
  const snake=tokenizeInline('Saved llm_computer_search_amazon.csv via draft_start_new.');
  assert.equal(snake.length,1);
  assert.equal(snake[0].type,'text');
  assert.equal(snake[0].text,'Saved llm_computer_search_amazon.csv via draft_start_new.');

  const code=tokenizeInline('Use `**not bold** https://example.com` and **bold** *italic* ~~old~~.');
  assert.deepEqual(code.map(t=>t.type),['text','code','text','strong','text','em','text','del','text']);
  assert.equal(code[1].text,'**not bold** https://example.com');

  const xss=tokenizeInline('<script>alert(1)</script> <img src=x onerror=alert(1)> [bad](javascript:alert(1)) [file](file:///etc/passwd) line1<br/>line2');
  assert.equal(xss.some(t=>t.type==='link'||t.type==='image'),false);
  assert.equal(xss.filter(t=>t.type==='br').length,1);
  assert.match(xss.filter(t=>t.type==='text').map(t=>t.text).join(''),/<script>alert\(1\)<\/script>/);
});

test('renderer and CSS wire safe DOM Markdown/table rendering without innerHTML and preview serves companion CSV MIME',()=>{
  const fs=require('node:fs');
  const path=require('node:path');
  const root=path.join(__dirname,'..');
  const renderer=fs.readFileSync(path.join(root,'renderer.js'),'utf8');
  const css=fs.readFileSync(path.join(root,'style.css'),'utf8');
  assert.match(renderer,/MessageContent\.parseMarkdownBlocks/);
  assert.match(renderer,/MessageContent\.tokenizeInline/);
  assert.match(renderer,/md-table-wrap/);
  const start=renderer.indexOf('function createSafeMessageLink(');
  const end=renderer.indexOf('function message(',start);
  assert.ok(start>0&&end>start);
  assert.doesNotMatch(renderer.slice(start,end),/innerHTML|outerHTML|insertAdjacentHTML/i);
  assert.match(css,/\.message-content\.is-markdown/);
  assert.match(css,/\.md-table-wrap/);
  assert.match(css,/\.message\.assistant\.has-table/);

  const {responseFor}=require('../preview');
  const snap={entry:'index.html',files:new Map([['index.html',Buffer.from('<h1>Hi</h1>')],['laptops.csv',Buffer.from('a,b\n1,2\n')]])};
  const csvRes=responseFor(snap,{url:'fieldwork-preview://project/laptops.csv',method:'GET'});
  assert.equal(csvRes.status,200);
  assert.match(csvRes.headers.get('content-type')||'',/^text\/csv/i);
});
