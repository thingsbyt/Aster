const isPaperTask=request=>/\b(?:papers?|stud(?:y|ies)|articles?)\b/i.test(String(request||''))&&/\b(?:build|create|make|implement|design|develop|write|research|investigate|compare|explain|analy[sz]e|read)\b/i.test(String(request||''))&&!/\b(?:abstract|summary)\s+only\b/i.test(String(request||''));
function arxivId(url){try{const u=new URL(url);if(!/(^|\.)arxiv\.org$/i.test(u.hostname))return null;const m=u.pathname.match(/^\/(?:abs|pdf|html)\/(.+?)(?:\.pdf)?\/?$/i);return m?m[1].replace(/v\d+$/i,''):null;}catch{return null;}}
function paperCoverage(request,actions){
 if(!isPaperTask(request))return {relevant:false,complete:false,attempted:false};
 const ids=new Set(actions.filter(a=>a.ok&&typeof a.source==='string'&&/\/abs\//i.test(a.source)).map(a=>arxivId(a.source)).filter(Boolean));
 if(!ids.size)return {relevant:false,complete:false,attempted:false};
 let attempted=false,best=0;
 for(const id of ids){const reads=actions.filter(a=>arxivId(a.source)===id&&((a.name==='read_web_pdf')||(['read_page','read_article'].includes(a.name)&&/\/html\//i.test(a.source||''))));if(reads.length)attempted=true;
 const valid=reads.filter(a=>a.ok&&Number.isInteger(a.offset)&&Number.isInteger(a.length)&&Number.isInteger(a.total)&&a.offset>=0&&a.length>0&&a.total>0&&a.offset+a.length<=a.total);if(!valid.length)continue;
 const total=valid[0].total,ranges=valid.filter(a=>a.total===total).map(a=>[a.offset,a.offset+a.length]).sort((a,b)=>a[0]-b[0]);let covered=0;for(const [start,end] of ranges){if(start>covered)break;covered=Math.max(covered,end);}best=Math.max(best,covered/total);if(covered>=total)return {relevant:true,complete:true,attempted:true,coverage:1};
 }
 // A failed PDF request has no source; it is still an attempt, never evidence of coverage.
 attempted ||= actions.some(a=>a.name==='read_web_pdf'&&!a.ok);
 return {relevant:true,complete:false,attempted,coverage:best};
}
function paperBuildNeedsDepth(request,actions){const c=paperCoverage(request,actions);return c.relevant&&!c.complete&&!c.attempted;}
function paperBuildLacksFullText(request,actions){const c=paperCoverage(request,actions);return c.relevant&&!c.complete;}
module.exports={paperCoverage,paperBuildNeedsDepth,paperBuildLacksFullText};
