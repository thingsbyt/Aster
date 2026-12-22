(function(root){
 function friendlyError(error){const text=String(error?.message||error||'Something went wrong.');return text.replace(/^Error invoking remote method ['"].+?['"]:\s*(?:Error:\s*)?/,'').trim()||'Something went wrong.';}
 if(typeof module!=='undefined'&&module.exports)module.exports={friendlyError};else root.friendlyError=friendlyError;
})(globalThis);
