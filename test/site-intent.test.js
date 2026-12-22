const test=require('node:test');const assert=require('node:assert/strict');const {requestedSite,siteQuery}=require('../site-intent');
test('site-specific requests select the requested website',()=>{assert.equal(requestedSite('Go to reddit and find comments about Lakeside.'),'reddit.com');assert.equal(requestedSite('Search arxiv.org for memory papers.'),'arxiv.org');assert.equal(requestedSite("Find a blower on Lowe's"),'lowes.com');assert.equal(requestedSite('Find me a laptop on Amazon for under $8,000.'),'amazon.com');assert.equal(requestedSite('Search for examples on example.com'),'example.com');});
test('general research and mixed-site requests do not force one website',()=>{assert.equal(requestedSite('What is Reddit?'),null);assert.equal(requestedSite('Compare comments on Reddit and papers on arxiv.org'),null);assert.equal(requestedSite('Find research about library projects'),null);});
test('site qualifiers are removed before using the site search box',()=>{assert.equal(siteQuery('site:reddit.com library project comments','reddit.com'),'library project comments');});
const {exclusiveSites}=require('../site-intent');
test('site-only instructions are recognized even without an action verb',()=>{assert.deepEqual(exclusiveSites('use reddit.com only'),['reddit.com']);assert.deepEqual(exclusiveSites('only reddit.com is allowed'),['reddit.com']);assert.deepEqual(exclusiveSites('use only reddit and arxiv.org'),['reddit.com','arxiv.org']);assert.equal(requestedSite('use reddit.com only'),'reddit.com');assert.equal(exclusiveSites('only two posts on reddit'),null);});

const {blockNewSiteRequests,scopedSearchSite,buildSiteFallbackQuery}=require('../site-intent');
test('natural language restrictions select only the requested sites',()=>{assert.deepEqual(exclusiveSites("don't use any websites other than arxiv and wikipedia"),['arxiv.org','wikipedia.org']);assert.deepEqual(exclusiveSites('Do not visit sites except reddit and arxiv.org.'),['reddit.com','arxiv.org']);assert.equal(exclusiveSites('compare arxiv and wikipedia'),null);});
test('session instruction blocks new site approval requests',()=>{assert.equal(blockNewSiteRequests("don't ask for any site access approvals for this session"),true);assert.equal(blockNewSiteRequests('never ask for website permissions'),true);assert.equal(blockNewSiteRequests('ask for site access approvals'),false);assert.equal(blockNewSiteRequests("don't ask for file approvals"),false);});
test('scoped searches stay on an allowed site and reject outside site qualifiers',()=>{const scope=['arxiv.org','wikipedia.org'];assert.equal(scopedSearchSite('site:en.wikipedia.org Turchin',scope),'en.wikipedia.org');assert.equal(scopedSearchSite('Turchin papers on arxiv',scope),'arxiv.org');assert.equal(scopedSearchSite('metasystem transition',scope,'https://en.wikipedia.org/wiki/X'),'en.wikipedia.org');assert.equal(scopedSearchSite('Turchin',scope),'arxiv.org');assert.throws(()=>scopedSearchSite('site:reddit.com Turchin',scope),/outside/);});

test('scopedSearchSite matches arbitrary multi-site domains and hostname stems',()=>{const scope=['sam.gov','grants.gov','herox.com'];assert.equal(scopedSearchSite('grants.gov organ-on-a-chip',scope),'grants.gov');assert.equal(scopedSearchSite('herox lung bioprinting challenge',scope),'herox.com');assert.equal(scopedSearchSite('site:sam.gov airway tissue',scope),'sam.gov');assert.throws(()=>scopedSearchSite('site:reddit.com grants',scope),/outside/);});

test('multi-site restriction and explicit web-search prompts never lock focusedSite onto a single domain',()=>{assert.equal(requestedSite('Search SAM.gov, Grants.gov, and herox.com for active grants. Restrict results strictly to SAM.gov, Grants.gov, and herox.com.'),null);assert.equal(requestedSite('Use DuckDuckGo web search with site:grants.gov, site:sam.gov, and site:herox.com to find organ-on-a-chip grants.'),null);assert.equal(requestedSite('Use web search on DuckDuckGo for site:sam.gov bioprinting.'),null);assert.equal(requestedSite('Use only sam.gov for contract opportunities.'),'sam.gov');});

test('exclusiveSites captures full multi-site lists before trailing only and parenthetical inclusions',()=>{
 assert.deepEqual(
  exclusiveSites('Search SAM.gov, Grants.gov (including simpler.grants.gov), and herox.com only (do not log in) for active grants'),
  ['sam.gov','grants.gov','simpler.grants.gov','herox.com']
 );
 assert.deepEqual(
  exclusiveSites('Search SAM.gov, Grants.gov, and herox.com only for active grants'),
  ['sam.gov','grants.gov','herox.com']
 );
 assert.deepEqual(
  exclusiveSites('Use only SAM.gov, Grants.gov (including simpler.grants.gov), and herox.com'),
  ['sam.gov','grants.gov','simpler.grants.gov','herox.com']
 );
 assert.equal(exclusiveSites('Look for active grants only.'),null);
});
test('buildSiteFallbackQuery adds site: qualifier once without duplicating it',()=>{
 assert.equal(buildSiteFallbackQuery('MacBook Pro 128GB','amazon.com'),'site:amazon.com MacBook Pro 128GB');
 assert.equal(buildSiteFallbackQuery('site:amazon.com MacBook Pro 128GB','amazon.com'),'site:amazon.com MacBook Pro 128GB');
 assert.equal(buildSiteFallbackQuery('site:www.amazon.com laptop 128GB','amazon.com'),'site:www.amazon.com laptop 128GB');
});
