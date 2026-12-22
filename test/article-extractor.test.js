const test=require('node:test');const assert=require('node:assert/strict');const {extractArticle,MAX_HTML}=require('../article-extractor');
test('article extraction rejects empty and oversized input before starting a process',async()=>{await assert.rejects(extractArticle(''),/under 2 MB/);await assert.rejects(extractArticle('x'.repeat(MAX_HTML+1)),/under 2 MB/);});
test('article extraction honors cancellation',async()=>{const c=new AbortController();c.abort();await assert.rejects(extractArticle('<html>content</html>',{signal:c.signal}),/stopped/i);});
