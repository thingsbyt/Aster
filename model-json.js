// JSON for model requests only: keep valid Unicode intact and replace isolated UTF-16 halves.
function modelJson(value){return JSON.stringify(value,(_key,item)=>typeof item==='string'?item.toWellFormed():item);}
module.exports={modelJson};
