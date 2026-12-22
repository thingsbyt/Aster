function privacyHeaders(headers,enabled){
 const result={...headers};
 if(enabled){for(const key of Object.keys(result))if(/^(?:sec-gpc|dnt)$/i.test(key))delete result[key];result['Sec-GPC']='1';result.DNT='1';}
 return result;
}
function installPrivacyHeaders(session,getEnabled){session.webRequest.onBeforeSendHeaders((details,callback)=>{callback({requestHeaders:/^https?:/i.test(details.url)?privacyHeaders(details.requestHeaders,getEnabled()):details.requestHeaders});});}
module.exports={privacyHeaders,installPrivacyHeaders};
