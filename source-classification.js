// Search-result pages can be useful leads, but do not establish what a linked source says.
function isSearchResults(raw){try{const u=new URL(raw),host=u.hostname.toLowerCase(),path=u.pathname.toLowerCase();return ((host==='duckduckgo.com'||host.endsWith('.duckduckgo.com'))&&(path==='/'||path==='/html/'||path==='/lite/')&&u.searchParams.has('q'))||((host==='google.com'||host.endsWith('.google.com')||host==='bing.com'||host.endsWith('.bing.com'))&&/^\/search\/?$/.test(path));}catch{return false;}}
function evidenceIsSearchResult(e){return e?.sourceType==='search_results'||isSearchResults(e?.url);}
module.exports={isSearchResults,evidenceIsSearchResult};
