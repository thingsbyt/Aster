'use strict';
// Preserve low-entropy platform hints and image negotiation. Suppress only
// device details and network estimates, including previously negotiated hints.
const detail=/^(?:sec-ch-ua-(?:arch|bitness|full-version(?:-list)?|model|platform-version|wow64|form-factors?)|(?:sec-ch-)?(?:device-memory|rtt|downlink|ect))$/i;
function minimize(headers){
 let removed=0;
 for(const k of Object.keys(headers))if(detail.test(k)){delete headers[k];removed++;}
 return removed;
}
const restricted=Object.freeze(['ch-ua-high-entropy-values','local-fonts','compute-pressure','window-management']);
function limitResponse(headers,type){
 let changed=false,policy;
 for(const name of Object.keys(headers)){
  if(/^permissions-policy$/i.test(name))policy=name;
  if(!/^(?:accept-ch|critical-ch)$/i.test(name))continue;
  const old=[].concat(headers[name]).join(',').split(',').map(x=>x.trim());
  const keep=old.filter(k=>!detail.test(k));
  if(old.length===keep.length)continue;
  if(keep.length)headers[name]=[keep.join(', ')];
  else if(/^accept-ch$/i.test(name))headers[name]=['']; // clear any prior opt-in
  else delete headers[name];
  changed=true;
 }
 if(type==='mainFrame'||type==='subFrame'){
  // Append deny-only entries. Preserve the merchant's payment directive,
  // CSP, framing rules and every unrelated existing restriction byte for byte.
  const name=policy||'Permissions-Policy';
  const previous=policy?[].concat(headers[name]):[];
  const additions=restricted.map(f=>f+'=()').join(', ');
  headers[name]=previous.concat(additions);changed=true;
 }
 return changed;
}
module.exports={minimize,limitResponse};
