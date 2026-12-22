'use strict';
// Public browsing only. Local model requests never go through this function.
// URL-level rules cannot attest to the remote server's DNS answers.
const {BlockList,isIP}=require('node:net');
const excluded=new BlockList();
for(const [network,bits] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],
 ['169.254.0.0',16],['172.16.0.0',12],['192.168.0.0',16],['198.18.0.0',15],['224.0.0.0',3]])
 excluded.addSubnet(network,bits,'ipv4');
function assertPublic(raw){
 const u=new URL(raw),host=u.hostname.toLowerCase().replace(/\.$/,'').replace(/^\[|\]$/g,'');
 const family=isIP(host);
 if(!['https:','http:'].includes(u.protocol)||u.username||u.password||!host||
   family===4&&excluded.check(host,'ipv4')||
   family===6&&(!/^[23][a-f0-9]{3}:/.test(host)||/^2002:|^2001:(?:0:|:)/.test(host))||
   !family&&(!host.includes('.')||/(^|\.)(localhost|intranet|internal|local|lan|home\.arpa)$/.test(host)))
   throw Error('Public browser access to private or local addresses is blocked.');
}
function transport(details){
 if(!/^(http|ws):/i.test(details.url)||details.resourceType==='mainFrame')return;
 if([details.initiatorOrigin,details.initiator,details.referrer].some(v=>/^https:/i.test(String(v))))
  throw Error('Insecure embedded request from an HTTPS page.');
}
module.exports={assertPublic,transport};
