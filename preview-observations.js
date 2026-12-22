// Identify an invalid counter without treating arbitrary page text as instructions.
function suspiciousPreview(value){
 if(typeof value==='string'){try{value=JSON.parse(value);}catch{const match=value.match(/\blives\s*[:=]?\s*(-\d+(?:\.\d+)?)/i);return match?'The observed lives counter was negative.':null;}}
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 for(const [key,item] of Object.entries(value)){if(/^lives$/i.test(key)&&typeof item==='number'&&item<0)return 'The observed lives counter was negative.';}
 return null;
}
function endedGame(value,expression=''){if(value===true&&/^(?:\s*|\s*\(\s*)(?:gameOver|over)(?:\s*\))?\s*$/i.test(expression))return true;if(typeof value==='string'){try{value=JSON.parse(value);}catch{return /^\s*true\s+over\b/i.test(value);}}return !!value&&typeof value==='object'&&!Array.isArray(value)&&(value.gameOver===true||value.over===true);}
module.exports={suspiciousPreview,endedGame};
