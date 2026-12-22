'use strict';
// Request-time evidence only. No cookie values, body, browsing log, DNS probes
// or page injection. An image's actual dimensions are unknown at this point.
const types=new Set(['image','ping','beacon','xhr','fetch','other']);
const identity=/^(?:u?id|user[_-]?id|visitor[_-]?id|(?:device|distinct|client|anonymous|recipient|subscriber|message|campaign|click|tracking|pixel|session|email)[_-]?id|visitor|recipient|subscriber|cid|uid|mid|rid|eid|uuid|gclid|msclkid|fbclid|ttclid|_ga|_fbp|_fbc|mc_eid|mc_cid|email|em|hash|email_hash|euid)$/i;
const event=/^(?:event|ev|en|event[_-]?name|e|pageview|page[_-]?url|action[_-]?name|url|referrer|document[_-]?location|impression|dl|dr|tid|ec|ea|rec|idsite|utm_campaign|screen[_-]?width|screen[_-]?height|sr)$/i;
function signalRequest(d,u,foreign){
 if(!types.has(d.resourceType)||!u||!/^https?:$/.test(u.protocol))return false;
 const method=(d.method||'GET').toUpperCase();
 if(!['GET','POST','HEAD'].includes(method))return false;
 let path=u.pathname;
 try{path=decodeURIComponent(path);}catch{}
 path=path.toLowerCase().replace(/\/+$/,'');
 // Do not infer tracking from incidental parameter names on sensitive paths.
 if(/\/(?:payments?|checkout|pay|wallet|apple[-_]?pay|authorize|auth|oauth2?|verify|verification|3ds2?|captcha|challenge|qr(?:code)?|sign[-_]?in|login|session(?![-_]replay)|callback)(?:[./_-]|$)/.test(path))return false;
 const image=d.resourceType==='image'||/\.(?:gif|png|webp|jpe?g)$/.test(path);
 const leaf=path.slice(path.lastIndexOf('/')+1).replace(/\.(?:gif|png|webp|jpe?g|php|aspx?|js)$/,'');
 const explicit=/^(?:(?:tracking|track|impression|conversion|open|email|analytics)[-_]?pixel|pixel[-_]?track|web[-_]?beacon|mail[-_]?open|email[-_]?open|read[-_]?receipt|page[-_]?view|ad[-_]?impression|cookie[-_]?sync|user[-_]?sync|matchcookie|user[-_]?match|setuid|__utm|__utmtr|__utm[a-z])$/.test(leaf);
 const generic=/^(?:1x1|pixel|pix|beacon|track|tracking|open|imp|impression|conversion|collect|transparent|spacer|clear|tr|hit|counter|view|event|log)$/.test(leaf);
 const analytics=/\/(?:analytics|telemetry|metrics|tracking|track|pixel|session[-_]?replay|web[-_]?vitals|fingerprint|beacons?|impressions?|pageviews?)(?:\/|$)/.test(path);
 const ingest=/\/(?:[gj]\/collect|analytics\/(?:collect|track|events?|batch)|(?:session[-_]?replay|fingerprint)\/(?:upload|ingest|collect|record|events?|batch)|matomo\.php|piwik\.php)$/.test(path);
 if(!generic&&!explicit&&!analytics&&!ingest)return false;
 let id=false,signal=false;
 for(const key of u.searchParams.keys()){
  id ||= identity.test(key);signal ||= event.test(key);
  if(id&&signal)break;
 }
 const ping=d.resourceType==='ping'||d.resourceType==='beacon';
 const telemetry=ping||method==='POST';
 if(explicit&&(image||telemetry||id||signal))return true;
 if(ingest&&(telemetry||id||signal))return true;
 if(image&&(generic||analytics)&&(id||signal||foreign&&/^(?:1x1|pixel|beacon|tracking|impression)$/.test(leaf)))return true;
 if(analytics&&telemetry&&(generic||id||signal))return true;
 return generic&&((id&&signal)||(ping&&(id||signal)));
}
module.exports={signalRequest};
