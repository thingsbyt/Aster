(function(root){
 function safeWebAddress(value){try{const u=new URL(value);return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password?u.href:null;}catch{return null;}}
 function isOpenInBrowserLabel(label){return /\bopen\s+in\s+(?:your\s+)?(?:system\s+|external\s+|default\s+)?browser\b/i.test(String(label||''));}
 function safeSandboxPath(value,extRe){
  const raw=String(value||'').trim();
  if(!/^sandbox:/i.test(raw))return null;
  const name=raw.slice('sandbox:'.length).trim();
  if(!name||name.length>200||/[\u0000-\u001f\u007f\s\\:]/.test(name)||name.startsWith('/'))return null;
  const parts=name.split('/');
  if(parts.some(p=>!p||p==='.'||p==='..'))return null;
  if(!extRe.test(name))return null;
  return name;
 }
 function safeSandboxImage(value){return safeSandboxPath(value,/\.(?:png|jpe?g|webp|svg)$/i);}
 function safeSandboxLink(value){return safeSandboxPath(value,/\.(?:html?|svg|png|jpe?g|webp|md|txt|json|csv)$/i);}

 function tokenizeMessage(input){
  const text=String(input||''), tokens=[],pattern=/(```[\s\S]*?```|`[^`\n]*`)|(!?)\[([^\]\n]*)\]\(((?:https?:\/\/|sandbox:)(?:[^\s()]|\([^\s()]*\))+)\)|(https?:\/\/[^\s<>"']+)/gi;let at=0,m;
  const push=t=>{if(t)tokens.push({type:'text',text:t});};
  while((m=pattern.exec(text))){push(text.slice(at,m.index));if(m[1])push(m[1]);else{let raw=m[4]||m[5],suffix='';if(m[5]){const punctuation=raw.match(/[.,!?;:]+$/);if(punctuation){suffix=punctuation[0];raw=raw.slice(0,-suffix.length);}while(raw.endsWith(')')&&(raw.match(/\)/g)||[]).length>(raw.match(/\(/g)||[]).length){raw=raw.slice(0,-1);suffix=')'+suffix;}}const sandboxImg=m[2]==='!'?safeSandboxImage(raw):null;const sandboxFile=m[2]!=='!'?safeSandboxLink(raw):null;if(sandboxImg){tokens.push({type:'sandbox-image',text:m[3]||sandboxImg,name:sandboxImg,url:'sandbox:'+sandboxImg});}else if(sandboxFile){tokens.push({type:'sandbox-link',text:m[3]||sandboxFile,name:sandboxFile,url:'sandbox:'+sandboxFile,openExternal:isOpenInBrowserLabel(m[3])});}else{const url=safeWebAddress(raw);if(url)tokens.push({type:m[2]==='!'?'image':'link',text:m[3]||raw,url,openExternal:m[2]!=='!'&&isOpenInBrowserLabel(m[3])});else push(m[0]);}push(suffix);}at=pattern.lastIndex;}push(text.slice(at));return tokens;
 }

 function isWordChar(ch){return !!ch&&/[A-Za-z0-9]/.test(ch);}

 function findBalancedParenEnd(text,openParenIndex){
  let depth=0;
  for(let i=openParenIndex;i<text.length;i++){
   const ch=text[i];
   if(ch==='\n'||ch==='\r'||ch===' '||ch==='\t')return -1;
   if(ch==='(')depth++;
   else if(ch===')'){depth--;if(depth===0)return i;}
  }
  return -1;
 }

 function parseMarkdownLinkAt(text,start){
  const isImage=text[start]==='!';
  const bracketStart=isImage?start+1:start;
  if(text[bracketStart]!=='[')return null;
  let labelEnd=-1,bracketDepth=0;
  for(let i=bracketStart;i<text.length;i++){
   const ch=text[i];
   if(ch==='\n')return null;
   if(ch==='\\'&&i+1<text.length){i++;continue;}
   if(ch==='[')bracketDepth++;
   else if(ch===']'){bracketDepth--;if(bracketDepth===0){labelEnd=i;break;}}
  }
  if(labelEnd<0||text[labelEnd+1]!=='(')return null;
  const closeParen=findBalancedParenEnd(text,labelEnd+1);
  if(closeParen<0)return null;
  const rawLabel=text.slice(bracketStart+1,labelEnd);
  const rawUrl=text.slice(labelEnd+2,closeParen);
  if(isImage){
   const sandboxName=safeSandboxImage(rawUrl);
   if(sandboxName)return {isImage:true,isSandboxImage:true,isSandboxLink:false,label:rawLabel,name:sandboxName,url:'sandbox:'+sandboxName,openExternal:false,end:closeParen+1};
  }else{
   const sandboxFile=safeSandboxLink(rawUrl);
   if(sandboxFile)return {isImage:false,isSandboxImage:false,isSandboxLink:true,label:rawLabel,name:sandboxFile,url:'sandbox:'+sandboxFile,openExternal:isOpenInBrowserLabel(rawLabel),end:closeParen+1};
  }
  const url=safeWebAddress(rawUrl);
  if(!url)return null;
  return {isImage,isSandboxImage:false,isSandboxLink:false,label:rawLabel,url,openExternal:!isImage&&isOpenInBrowserLabel(rawLabel),end:closeParen+1};
 }

 function findClosingDelimiter(text,start,delim,wordBoundary){
  for(let i=start;i<=text.length-delim.length;i++){
   if(text[i]==='\n')return -1;
   if(text[i]==='\\'&&i+1<text.length){i++;continue;}
   if(text[i]==='`'){
    let ticks=1;while(text[i+ticks]==='`')ticks++;
    const close=text.indexOf('`'.repeat(ticks),i+ticks);
    if(close>=0){i=close+ticks-1;continue;}
   }
   if(text.startsWith(delim,i)){
    if(i===start)continue;
    if(/\s/.test(text[i-1]))continue;
    if(delim.length===1&&text[i+1]===delim)continue;
    if(wordBoundary&&isWordChar(text[i+delim.length]))continue;
    return i;
   }
  }
  return -1;
 }

 function tokenizeInline(input,depth=0){
  const text=String(input||''),tokens=[];
  let buf='';
  const flush=()=>{if(buf){tokens.push({type:'text',text:buf});buf='';}};
  const len=text.length;
  let i=0;
  while(i<len){
   const ch=text[i];
   if(ch==='\\'&&i+1<len&&/[\\`*_{}[\]()#+\-.!|~<>]/.test(text[i+1])){
    buf+=text[i+1];i+=2;continue;
   }
   if(ch==='`'){
    let ticks=1;while(text[i+ticks]==='`')ticks++;
    const marker='`'.repeat(ticks);
    const close=text.indexOf(marker,i+ticks);
    if(close>=0&&!text.slice(i+ticks,close).includes('\n')){
     flush();
     let code=text.slice(i+ticks,close);
     if(code.length>=2&&code.startsWith(' ')&&code.endsWith(' ')&&code.trim().length)code=code.slice(1,-1);
     tokens.push({type:'code',text:code});
     i=close+ticks;continue;
    }
   }
   if(ch==='<'&&/^<br\s*\/?>/i.test(text.slice(i,i+8))){
    const m=text.slice(i,i+8).match(/^<br\s*\/?>/i);
    if(m){flush();tokens.push({type:'br'});i+=m[0].length;continue;}
   }
   if(ch==='['||(ch==='!'&&text[i+1]==='[')){
    const link=parseMarkdownLinkAt(text,i);
    if(link){
     flush();
     if(link.isSandboxImage){
      tokens.push({type:'sandbox-image',text:link.label||link.name,name:link.name,url:link.url});
     }else if(link.isSandboxLink){
      const children=depth<3&&link.label?tokenizeInline(link.label,depth+1):[{type:'text',text:link.label||link.name}];
      tokens.push({type:'sandbox-link',text:link.label||link.name,name:link.name,url:link.url,openExternal:!!link.openExternal,children});
     }else if(link.isImage){
      tokens.push({type:'image',text:link.label||link.url,url:link.url});
     }else{
      const children=depth<3&&link.label?tokenizeInline(link.label,depth+1):[{type:'text',text:link.label||link.url}];
      tokens.push({type:'link',text:link.label||link.url,url:link.url,openExternal:!!link.openExternal,children});
     }
     i=link.end;continue;
    }
   }
   if((ch==='h'||ch==='H')&&/^https?:\/\/[^\s<>"']+/i.test(text.slice(i))){
    const m=text.slice(i).match(/^https?:\/\/[^\s<>"']+/i);
    if(m){
     let raw=m[0],suffix='';
     const punctuation=raw.match(/[.,!?;:]+$/);
     if(punctuation){suffix=punctuation[0];raw=raw.slice(0,-suffix.length);}
     while(raw.endsWith(')')&&(raw.match(/\)/g)||[]).length>(raw.match(/\(/g)||[]).length){raw=raw.slice(0,-1);suffix=')'+suffix;}
     const url=safeWebAddress(raw);
     if(url){
      flush();
      tokens.push({type:'link',text:raw,url,children:[{type:'text',text:raw}]});
      if(suffix)buf+=suffix;
      i+=m[0].length;continue;
     }
    }
   }
   if(depth<3){
    if((text.startsWith('**',i)||text.startsWith('__',i))&&i+2<len&&!/\s/.test(text[i+2])){
     const delim=text.slice(i,i+2);
     const wordBoundary=delim==='__';
     if(!wordBoundary||!isWordChar(text[i-1])){
      const close=findClosingDelimiter(text,i+2,delim,wordBoundary);
      if(close>i+2){
       flush();
       tokens.push({type:'strong',children:tokenizeInline(text.slice(i+2,close),depth+1)});
       i=close+2;continue;
      }
     }
    }
    if(text.startsWith('~~',i)&&i+2<len&&!/\s/.test(text[i+2])){
     const close=findClosingDelimiter(text,i+2,'~~',false);
     if(close>i+2){
      flush();
      tokens.push({type:'del',children:tokenizeInline(text.slice(i+2,close),depth+1)});
      i=close+2;continue;
     }
    }
    if((ch==='*'||ch==='_')&&text[i+1]!==ch&&i+1<len&&!/\s/.test(text[i+1])){
     const wordBoundary=ch==='_';
     if(!wordBoundary||!isWordChar(text[i-1])){
      const close=findClosingDelimiter(text,i+1,ch,wordBoundary);
      if(close>i+1){
       flush();
       tokens.push({type:'em',children:tokenizeInline(text.slice(i+1,close),depth+1)});
       i=close+1;continue;
      }
     }
    }
   }
   buf+=ch;i++;
  }
  flush();
  return tokens;
 }

 function splitTableRow(line){
  let s=String(line||'').trim();
  if(s.startsWith('|'))s=s.slice(1);
  if(s.endsWith('|')&&!s.endsWith('\\|'))s=s.slice(0,-1);
  const cells=[];let cur='',inCode=false;
  for(let i=0;i<s.length;i++){
   const ch=s[i];
   if(ch==='\\'&&i+1<s.length&&s[i+1]==='|'){cur+='|';i++;continue;}
   if(ch==='`'){inCode=!inCode;cur+=ch;continue;}
   if(ch==='|'&&!inCode){cells.push(cur.trim());cur='';continue;}
   cur+=ch;
  }
  cells.push(cur.trim());
  return cells;
 }

 function parseTableSeparator(line){
  const trimmed=String(line||'').trim();
  if(!trimmed||!/[-|]/.test(trimmed))return null;
  if(!/^[\s|:-]+$/.test(trimmed))return null;
  const cells=splitTableRow(trimmed);
  if(!cells.length)return null;
  const hasOuterPipe=trimmed.startsWith('|')||trimmed.endsWith('|');
  if(cells.length===1&&!hasOuterPipe)return null;
  const alignments=[];
  for(const cell of cells){
   const c=cell.trim();
   if(!/^:?-{2,}:?$/.test(c)&&!(cells.length>=2&&/^:?-{1,}:?$/.test(c)))return null;
   if(c.startsWith(':')&&c.endsWith(':'))alignments.push('center');
   else if(c.endsWith(':'))alignments.push('right');
   else if(c.startsWith(':'))alignments.push('left');
   else alignments.push(null);
  }
  return alignments;
 }

 function normalizeRowCells(cells,colCount){
  if(cells.length===colCount)return cells;
  if(cells.length<colCount)return [...cells,...Array(colCount-cells.length).fill('')];
  return [...cells.slice(0,colCount-1),cells.slice(colCount-1).join(' | ')];
 }

 const FENCE_OPEN_RE=/^ {0,3}(`{3,}|~{3,})[ \t]*([^\s`~]*)[ \t]*$/;
 const HEADING_RE=/^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/;
 const HR_RE=/^ {0,3}(?:(-[ \t]*){3,}|(\*[ \t]*){3,}|(_[ \t]*){3,})$/;
 const UL_RE=/^ {0,3}[-*+][ \t]+(.*)$/;
 const OL_RE=/^ {0,3}(\d{1,4})[.)][ \t]+(.*)$/;
 const BQ_RE=/^ {0,3}> ?(.*)$/;

 function startsSpecialBlock(lines,i){
  const line=lines[i];
  if(!line||!line.trim())return true;
  if(FENCE_OPEN_RE.test(line)||HEADING_RE.test(line)||HR_RE.test(line)||BQ_RE.test(line)||UL_RE.test(line)||OL_RE.test(line))return true;
  if(line.includes('|')&&i+1<lines.length){
   const sep=parseTableSeparator(lines[i+1]);
   if(sep&&splitTableRow(line).length===sep.length)return true;
  }
  return false;
 }

 function parseMarkdownBlocks(input,depth=0){
  const lines=String(input||'').replace(/\r\n?/g,'\n').split('\n');
  const blocks=[];
  let i=0;
  while(i<lines.length){
   const line=lines[i];
   if(!line.trim()){i++;continue;}

   const fence=line.match(FENCE_OPEN_RE);
   if(fence){
    const markerChar=fence[1][0],markerLen=fence[1].length,lang=fence[2]||'';
    const closeRe=new RegExp(`^ {0,3}${markerChar}{${markerLen},}[ \\t]*$`);
    const codeLines=[];i++;
    while(i<lines.length&&!closeRe.test(lines[i])){codeLines.push(lines[i]);i++;}
    if(i<lines.length)i++;
    blocks.push({type:'code',lang,text:codeLines.join('\n')});
    continue;
   }

   if(line.includes('|')&&i+1<lines.length){
    const alignments=parseTableSeparator(lines[i+1]);
    const headers=alignments?splitTableRow(line):null;
    if(alignments&&headers&&headers.length===alignments.length&&(headers.length>=2||(line.trim().startsWith('|')&&line.trim().endsWith('|')))){
     const rows=[];i+=2;
     while(i<lines.length&&lines[i].trim()&&lines[i].includes('|')&&!FENCE_OPEN_RE.test(lines[i])&&!HEADING_RE.test(lines[i])&&!HR_RE.test(lines[i])&&!BQ_RE.test(lines[i])){
      rows.push(normalizeRowCells(splitTableRow(lines[i]),headers.length));
      i++;
     }
     blocks.push({type:'table',headers,alignments,rows});
     continue;
    }
   }

   const heading=line.match(HEADING_RE);
   if(heading){
    blocks.push({type:'heading',level:heading[1].length,text:heading[2].trim()});
    i++;continue;
   }

   if(HR_RE.test(line)){
    blocks.push({type:'hr'});
    i++;continue;
   }

   if(BQ_RE.test(line)){
    const qLines=[];
    while(i<lines.length){
     const bm=lines[i].match(BQ_RE);
     if(bm){qLines.push(bm[1]);i++;}
     else break;
    }
    const inner=qLines.join('\n');
    blocks.push({type:'blockquote',blocks:depth<3?parseMarkdownBlocks(inner,depth+1):[{type:'paragraph',text:inner}]});
    continue;
   }

   const ul=line.match(UL_RE),ol=!ul?line.match(OL_RE):null;
   if(ul||ol){
    const ordered=!!ol;
    const start=ordered?Math.max(1,Number.parseInt(ol[1],10)||1):1;
    const items=[];
    const itemRe=ordered?OL_RE:UL_RE;
    while(i<lines.length){
     const m=lines[i].match(itemRe);
     if(!m)break;
     const parts=[ordered?m[2]:m[1]];
     i++;
     while(i<lines.length&&lines[i].trim()&&!itemRe.test(lines[i])&&!FENCE_OPEN_RE.test(lines[i])&&!HEADING_RE.test(lines[i])&&!HR_RE.test(lines[i])){
      if(/^ {2,}\S/.test(lines[i])){
       parts.push(lines[i].trimEnd());
       i++;
      }else if(!startsSpecialBlock(lines,i)){
       parts.push(lines[i].trim());
       i++;
      }else break;
     }
     items.push(parts.join('\n'));
    }
    blocks.push({type:'list',ordered,start,items});
    continue;
   }

   const paraLines=[line];i++;
   while(i<lines.length&&lines[i].trim()&&!startsSpecialBlock(lines,i)){
    paraLines.push(lines[i]);i++;
   }
   blocks.push({type:'paragraph',text:paraLines.join('\n')});
  }
  return blocks;
 }

 const api={safeWebAddress,safeSandboxImage,safeSandboxLink,isOpenInBrowserLabel,tokenizeMessage,tokenizeInline,parseMarkdownBlocks};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.MessageContent=api;
})(globalThis);
