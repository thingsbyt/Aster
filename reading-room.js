'use strict';
const {SaxesParser}=require('saxes');
const {assertPublic}=require('./web-boundary');
const {download}=require('./public-download');
const {atomic}=require('./private-record');
const fs=require('node:fs');
const catalog=[
 ['AI & models','hf','Hugging Face','Model releases, open tools and tutorials','https://huggingface.co/blog/feed.xml'],
 ['AI & models','openai','OpenAI','Research and product announcements','https://openai.com/news/rss.xml'],
 ['AI & models','deepmind','Google DeepMind','Machine learning and science','https://deepmind.google/blog/rss.xml'],
 ['AI & models','llama','llama.cpp','Local inference and GGUF releases','https://github.com/ggml-org/llama.cpp/releases.atom'],
 ['AI & models','unsloth','Unsloth','Local model training and release notes','https://github.com/unslothai/unsloth/releases.atom'],
 ['Research','ai','arXiv / AI','Artificial intelligence papers','https://rss.arxiv.org/rss/cs.AI'],
 ['Research','ml','arXiv / Machine learning','Learning algorithms and experiments','https://rss.arxiv.org/rss/cs.LG'],
 ['Research','nlp','arXiv / Language','Language models and NLP papers','https://rss.arxiv.org/rss/cs.CL'],
 ['Research','vision','arXiv / Vision','Computer vision and graphics','https://rss.arxiv.org/rss/cs.CV'],
 ['Technology','verge','The Verge','Devices, platforms and culture','https://www.theverge.com/rss/index.xml'],
 ['Technology','wired','WIRED','Technology and society','https://www.wired.com/feed/rss'],
 ['Technology','engadget','Engadget','Hardware, consumer tech and reviews','https://www.engadget.com/rss.xml'],
 ['Science & space','jpl','NASA / JPL','Space missions, astronomy and robotics','https://www.jpl.nasa.gov/feeds/news/'],
 ['Science & space','nature','Nature','New research and discoveries','https://www.nature.com/nature.rss'],
 ['Science & space','environment','BBC Science','Science and the environment','https://feeds.bbci.co.uk/news/science_and_environment/rss.xml'],
 ['Business','tc','TechCrunch','Startups, funding and acquisitions','https://techcrunch.com/feed/'],
 ['Business','bbc-business','BBC Business','Companies, markets and the economy','https://feeds.bbci.co.uk/news/business/rss.xml'],
 ['Business','nyt-business','NYT Business','Industry and finance','https://rss.nytimes.com/services/xml/rss/nyt/Business.xml'],
 ['News & culture','world','BBC World','International headlines','https://feeds.bbci.co.uk/news/world/rss.xml'],
 ['News & culture','arts','BBC Arts','Film, music and entertainment','https://feeds.bbci.co.uk/news/entertainment_and_arts/rss.xml'],
 ['News & culture','nyt','The New York Times','US and world headlines','https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml']
].map(([group,id,name,about,url])=>Object.freeze({group,id,name,about,url}));
const byID=new Map(catalog.map(r=>[r.id,r]));
function plain(s){
 return String(s||'').slice(0,1800).replace(/<[^<>]{1,400}>/g,' ').replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39);/g,x=>({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'",'&nbsp;':' ','&#39;':"'"}[x]))
  .replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim().slice(0,240);
}
function article(raw,base){
 if(!raw||raw.length>2048)return null;
 try{
  const url=new URL(raw.trim(),base);assertPublic(url);
  if(url.protocol!=='https:'||url.port)return null;
  for(const key of [...url.searchParams.keys()])if(/^(utm_|gclid$|fbclid$)/i.test(key))url.searchParams.delete(key);
  return url.href;
 }catch{return null;}
}
function parseFeed(xml,base){
 if(typeof xml!=='string'||xml.length>4194304)throw Error('Feed too large.');
 const rows=[],seen=new Set(),p=new SaxesParser();
 let root,depth=0,level=0,item,field='';
 const name=x=>x.toLowerCase().split(':').pop();
 p.on('doctype',()=>{throw Error('DTD not supported.');});
 p.on('opentag',t=>{
  if(++depth>48)throw Error('Nesting limit.');
  const tag=name(t.name);
  if(depth===1){root=tag;if(!['feed','rss','rdf'].includes(root))throw Error('Expected a feed.');}
  if(!item&&['entry','item'].includes(tag)){
   level=depth;item={title:'',link:'',date:'',published:'',guid:'',summary:''};return;
  }
  if(!item||depth!==level+1)return;
  field=({title:'title',summary:'summary',description:'summary',link:'link',guid:'guid',id:'guid',date:'date',pubdate:'published',published:'published',updated:'date'})[tag]||'';
  if((field==='date'||field==='published')&&item[field].trim())field='';
  if(field==='link'&&t.attributes.href){
   if((!t.attributes.rel||t.attributes.rel==='alternate')&&!item.link.trim())item.link=t.attributes.href;
   field='';
  }
 });
 const collect=value=>{if(item&&field&&Object.hasOwn(item,field))item[field]=(item[field]+value).slice(0,2400);};
 p.on('text',collect);p.on('cdata',collect);
 p.on('closetag',()=>{
  if(item&&depth===level+1)field='';
  if(item&&depth===level){
   const title=plain(item.title),url=article(item.link.trim()||(/^https:\/\//.test(item.guid)?item.guid:''),base);
   const date=Date.parse(item.published.trim()||item.date);
   if(rows.length<40&&title&&url&&!seen.has(url)){
    const summary=plain(item.summary);
    rows.push({title,url,...(summary?{summary}:{}),time:Number.isFinite(date)&&date<=Date.now()+86400000?date:0});seen.add(url);
   }
   item=null;field='';
  }
  depth--;
 });
 p.write(xml).close();
 return rows;
}
async function read(feed,signal){
 const home=new URL(feed.url);
 const buf=await download(feed.url,{signal,limit:4194304,ms:13000,accept:'application/rss+xml, application/atom+xml, application/xml, text/xml, */*;q=0.1',
  allow:url=>url.hostname===home.hostname&&(home.hostname!=='github.com'||url.pathname===home.pathname)});
 return parseFeed(buf.toString('utf8'),feed.url);
}
class ReadingRoom{
 constructor(file,codec,reader=read){
  this.file=file;this.codec=codec;this.reader=reader;this.data=null;this.active=new Map();
 }
 load(){
  if(this.data)return;
  let ids=[];
  if(fs.existsSync(this.file)){
   const s=fs.readFileSync(this.file,'utf8');ids=this.codec?this.codec.decode(s):JSON.parse(s);
   if(!Array.isArray(ids))throw Error('Feed list unavailable.');
  }
  this.data=new Map(ids.filter(id=>byID.has(id)).map(id=>[id,{id,items:[]}]));
 }
 state(){
  this.load();return {catalog,following:[...this.data.values()]};
 }
 follow(id,on){
  this.load();
  if(!byID.has(id)||typeof on!=='boolean')throw Error('Unknown feed.');
  const next=new Map(this.data);
  if(on&&!next.has(id))next.set(id,{id,items:[]});
  if(!on)next.delete(id);
  const ids=[...next.keys()];
  atomic(this.file,this.codec?JSON.parse(this.codec.encode(JSON.stringify(ids))):ids);
  this.data=next;
  return this.state();
 }
 async refresh(id,signal){
  this.load();
  const entry=this.data.get(id);if(!entry)throw Error('Follow this feed first.');
  if(this.active.has(id))return this.active.get(id);
  if(this.active.size>=4)throw Error('Four feeds are already updating.');
  const op=(async()=>{
   try{
    const items=await this.reader(byID.get(id),signal);
    if(items.length){entry.items=items;entry.time=Date.now();entry.error='';}
    else entry.error='No readable stories returned.';
   }catch{entry.error='Could not refresh. Try again later.';}
   return this.state();
  })();
  this.active.set(id,op);
  try{return await op;}finally{this.active.delete(id);}
 }
}
module.exports={ReadingRoom,parseFeed,catalog,article};
