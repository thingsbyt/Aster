function canonicalPage(raw){const u=new URL(raw);u.hash='';for(const key of [...u.searchParams.keys()])if(/^utm_|^(?:fbclid|gclid)$/i.test(key))u.searchParams.delete(key);u.searchParams.sort();return u.href;}
class ResearchClaims{
 constructor(){this.pages=new Map();this.searches=new Map();}
 claimPage(url,label){const key=canonicalPage(url),entry=this.pages.get(key);if(entry&&entry.owner!==label)return entry.owner;if(!entry)this.pages.set(key,{owner:label,committed:false});return null;}
 commitPage(url,label){const entry=this.pages.get(canonicalPage(url));if(entry?.owner===label)entry.committed=true;}
 releasePage(url,label){const key=canonicalPage(url),entry=this.pages.get(key);if(entry?.owner===label&&!entry.committed)this.pages.delete(key);}
 claimSearch(query,label){const key=query.trim().replace(/\s+/g,' ').toLowerCase(),owner=this.searches.get(key);if(owner&&owner!==label)return owner;this.searches.set(key,label);return null;}
}
module.exports={ResearchClaims,canonicalPage};
