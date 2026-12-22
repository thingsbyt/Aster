const DRAFT_LEGACY_TOOLS=new Set(['draft_start_new','draft_edit','create_file','edit_file']);
const PYTHON_TOOLS=new Set(['sandbox','sandbox_run_python','run_python']);
const KERNEL_REQUIRE_MATCH=new Set(['draft','sandbox','sandbox_run_python','run_python']);

function decodePartialJsonString(raw,startIndex){
 let escaped=false,end=startIndex;
 for(;end<raw.length;end++){
  const c=raw[end];
  if(!escaped&&c==='"')break;
  if(!escaped&&c==='\\')escaped=true;
  else escaped=false;
 }
 let encoded=raw.slice(startIndex,end),decoded='';
 for(let trim=0;encoded.length&&trim<6;trim++){
  try{decoded=JSON.parse('"'+encoded+'"');break;}catch{encoded=encoded.slice(0,-1);}
 }
 return {decoded,nextIndex:end<raw.length?end+1:raw.length};
}

function extractTargetName(prefix){
 if(!prefix)return '';
 const m=/(?<!\\)"(?:name|draft_name|path)"\s*:\s*"/.exec(prefix);
 if(!m)return '';
 const {decoded}=decodePartialJsonString(prefix,m.index+m[0].length);
 const clean=String(decoded||'').replace(/[\r\n\t]+/g,' ').trim();
 return clean.length>80?clean.slice(0,77)+'…':clean;
}

function draftPreview(name,raw){
 if(typeof name!=='string'||typeof raw!=='string')return null;
 let fields=null,kind='draft';
 if(name==='draft_edit')fields=['replace'];
 else if(name==='edit_file')fields=['replace','content'];
 else if(DRAFT_LEGACY_TOOLS.has(name))fields=['content'];
 else if(name==='draft')fields=['content','replace'];
 else if(PYTHON_TOOLS.has(name)){fields=['code'];kind='python';}
 else return null;

 const expression=new RegExp(`(?<!\\\\)"(?:${fields.join('|')})"\\s*:\\s*"`,'g');
 let match,parts=[],firstMatchIndex=-1;
 while((match=expression.exec(raw))){
  if(firstMatchIndex<0)firstMatchIndex=match.index;
  const {decoded,nextIndex}=decodePartialJsonString(raw,expression.lastIndex);
  if(decoded)parts.push(decoded);
  expression.lastIndex=nextIndex;
 }
 if(KERNEL_REQUIRE_MATCH.has(name)&&!parts.length)return null;
 const text=parts.join('\n\n');
 const target=firstMatchIndex>0?extractTargetName(raw.slice(0,firstMatchIndex)):'';
 return {text:text.slice(-40000),characters:text.length,kind,target};
}

module.exports={draftPreview};
