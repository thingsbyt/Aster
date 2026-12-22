const test=require('node:test');
const assert=require('node:assert/strict');
const {isSearchResults,evidenceIsSearchResult}=require('../source-classification');
const {guardPlan}=require('../plan-evidence');
test('search snippets are distinguished from opened source pages',()=>{
 assert.equal(isSearchResults('https://duckduckgo.com/?q=example'),true);
 assert.equal(isSearchResults('https://www.google.com/search?q=example'),true);
 assert.equal(isSearchResults('https://example.com/search?q=example'),false);
 assert.equal(evidenceIsSearchResult({sourceType:'search_results',url:'https://example.com'}),true);
});
test('search result snippets cannot confirm a dated plan step',()=>{
 const step={title:'Verify launch date',check:'Check the launch date',status:'done'};
 const e={title:'Launch',url:'https://duckduckgo.com/?q=launch',excerpt:'Launch date is January 2, 2027',recorded:'2026-12-02T12:00:00Z'};
 assert.equal(guardPlan([step],[e],'2026-12-02T00:00:00Z').steps[0].status,'pending');
 assert.equal(guardPlan([step],[{...e,url:'https://example.com/launch'}],'2026-12-02T00:00:00Z').steps[0].status,'done');
});
