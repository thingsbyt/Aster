const aliases=[['reddit','reddit.com'],['arxiv','arxiv.org'],["lowe's",'lowes.com'],['lowes','lowes.com'],['wikipedia','wikipedia.org'],['amazon','amazon.com']];
const siteToken="(?:www\\.)?(?:[a-z0-9-]+(?:\\.[a-z0-9-]+)+|reddit|arxiv|lowe's|lowes|wikipedia|amazon)";
const siteItem=`${siteToken}(?:\\s*\\((?:(?:including|e\\.g\\.|such as|and|or)\\s+)?${siteToken}(?:\\s*(?:,\\s*(?:(?:and|or|&)\\s+)?|\\s+(?:and|or|&)\\s+)${siteToken})*\\))?`;
const siteList=`${siteItem}(?:(?:\\s*,\\s*(?:(?:and|or|&)\\s+)?|\\s+(?:and|or|&)\\s+)${siteItem})*`;
const COMMON_TLD_DOMAIN_RE=/(?:^|[\s(,"'`\[])(?:https?:\/\/)?(?:www\.)?([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.(?:com|org|gov|edu|net|io|ai|co|uk|ca|de|fr|jp|au|us|info|biz|me|app|dev|gg|tv|news|science|health|med|int|mil))\b/gi;
const WEB_SEARCH_INTENT_RE=/\b(?:duckduckgo|web\s+search|search\s+the\s+web)\b/i;

function canonical(name){name=name.toLowerCase().replace(/^www\./,'');return aliases.find(([key])=>key===name)?.[1]||name;}
function exclusiveSites(text){
 if(typeof text!=='string')return null;
 const after=new RegExp(`\\bonly\\s+(?:(?:use|visit|browse|search|access)\\s+)?(${siteList})`,'i');
 const except=new RegExp(`\\b(?:don['’]t|do not|never)\\s+(?:use|visit|browse|search|access|open)\\s+(?:any\\s+)?(?:websites?|sites?|domains?)\\s+(?:other than|except)\\s+(${siteList})`,'i');
 const before=new RegExp(`\\b(${siteList})\\s+(?:(?:is|are)\\s+the\\s+)?only\\b`,'i');
 const match=text.match(except)||text.match(after)||text.match(before);if(!match)return null;
 const found=match[1].match(new RegExp(siteToken,'gi'))||[];const sites=[...new Set(found.map(canonical))];
 return sites.length?sites:null;
}
function requestedSite(text){
 const scope=exclusiveSites(text);
 if(scope?.length===1)return scope[0];
 if(scope?.length>1)return null;
 if(typeof text!=='string'||!text.trim()||!/\b(?:go|open|visit|browse|search|find|look|check|read|dig|use)\b/i.test(text))return null;
 if(WEB_SEARCH_INTENT_RE.test(text))return null;
 const lower=text.toLowerCase(),found=new Set();
 for(const [name,domain] of aliases){const escaped=name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');if(new RegExp(`\\b${escaped}(?:\\.com|\\.org)?\\b`,'i').test(lower))found.add(domain);}
 for(const match of lower.matchAll(/\b(?:on|in|from|to|at)\s+(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)\b/g))found.add(canonical(match[1]));
 for(const match of lower.matchAll(COMMON_TLD_DOMAIN_RE))found.add(canonical(match[1]));
 for(const match of lower.matchAll(/\bsite:(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)\b/g))found.add(canonical(match[1]));
 return found.size===1?[...found][0]:null;
}
function siteQuery(query,domain){const clean=query.replace(new RegExp(`\\bsite:(?:www\\.)?${domain.replace(/\./g,'\\.')}\\b`,'gi'),' ').replace(/\s+/g,' ').trim();return clean||query;}
function blockNewSiteRequests(text){return typeof text==='string'&&/\b(?:don['’]t|do not|never)\s+ask\s+(?:me\s+)?(?:for\s+)?(?:any\s+)?(?:(?:new|additional)\s+)?(?:site|website|domain)(?:\s+access)?\s+(?:approvals?|permissions?|requests?)\b/i.test(text);}
function scopedSearchSite(query,scope,current=''){
 if(!scope||!scope.length)return null;
 const text=String(query||'').toLowerCase(),qualified=[...text.matchAll(/\bsite:((?:[a-z0-9-]+\.)+[a-z]{2,})/g)].map(x=>x[1].replace(/^www\./,''));
 const belongs=host=>scope.some(domain=>host===domain||host.endsWith('.'+domain));
 if(qualified.some(host=>!belongs(host)))throw new Error('That search names a site outside the sites allowed for this task.');
 if(qualified.length)return qualified[0];
 for(const [alias,domain] of aliases){if(scope.includes(domain)&&new RegExp(`\\b${alias.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}(?:\\.org|\\.com)?\\b`,'i').test(text))return domain;}
 for(const domain of scope){const escaped=domain.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');if(new RegExp(`\\b(?:www\\.)?${escaped}\\b`,'i').test(text))return domain;}
 for(const domain of scope){const stem=domain.split('.')[0];if(stem&&stem.length>=3&&new RegExp(`\\b${stem.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}\\b`,'i').test(text))return domain;}
 try{const host=new URL(current).hostname.replace(/^www\./,'');if(belongs(host))return host;}catch{}
 return scope[0];
}
function buildSiteFallbackQuery(query,domain){
 const clean=String(query||'').trim();
 if(!clean||!domain)return clean;
 const bare=String(domain).toLowerCase().replace(/^www\./,'');
 if(new RegExp(`\\bsite:(?:www\\.)?${bare.replace(/\./g,'\\.')}\\b`,'i').test(clean))return clean;
 return `site:${bare} ${clean}`.slice(0,300);
}
module.exports={requestedSite,exclusiveSites,siteQuery,blockNewSiteRequests,scopedSearchSite,buildSiteFallbackQuery};
