(function(root){
'use strict';
// The primitives see one observation, never a target, problem id or solution.
// Zero denotes empty space. 'background' exchanges the mode with zero for
// streams that use a different background. Ties follow first appearance.
const limit=30,stats=new WeakMap(),ops=Object.create(null);
const copy=g=>g.map(row=>row.slice());
function make(h,w,fn){
 if(h<1||w<1||h>limit||w>limit)return null;
 const out=new Array(h);
 for(let y=0;y<h;y++){
  const row=out[y]=new Array(w);
  if(!fn)row.fill(0);
  else for(let x=0;x<w;x++)row[x]=fn(y,x);
 }
 return out;
}
function inspect(g){
 if(!Array.isArray(g)||!g.length||g.length>limit||!Array.isArray(g[0]))return null;
 const h=g.length,w=g[0].length;
 if(!w||w>limit)return null;
 // Check contents as well as identity. Editing a previously seen buffer
 // must never reuse its old histogram, partition or component boundaries.
 const old=stats.get(g);
 let same=!!old&&old.h===h&&old.w===w;
 for(let y=0;y<h;y++){
  const row=g[y];
  if(!Array.isArray(row)||row.length!==w)return null;
  for(let x=0;x<w;x++){
   const v=row[x];
   if(!Number.isInteger(v)||v<0||v>9)return null;
   if(same&&v!==old.flat[y*w+x])same=false;
  }
 }
 if(same)return old;
 const flat=new Uint8Array(h*w),counts=new Uint16Array(10),colors=[];
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const v=flat[y*w+x]=g[y][x];
  if(counts[v]++===0)colors.push(v);
 }
 const order=colors.slice().sort((a,b)=>counts[b]-counts[a]);
 const fg=order.filter(Boolean),common=fg[0]||0;
 const rare=fg.find(k=>counts[k]===counts[fg.at(-1)])||0;
 const s={g,h,w,flat,counts,colors,mode:order[0],fg,common,rare};
 stats.set(g,s);return s;
}
function bounds(g,accept){
 let top=g.length,left=g[0].length,bottom=-1,right=-1;
 for(let y=0;y<g.length;y++)for(let x=0;x<g[y].length;x++){
  if(!accept(g[y][x]))continue;
  top=Math.min(top,y);bottom=Math.max(bottom,y);
  left=Math.min(left,x);right=Math.max(right,x);
 }
 return bottom<0?null:{top,left,h:bottom-top+1,w:right-left+1};
}
function cut(g,b){
 return b?g.slice(b.top,b.top+b.h).map(r=>r.slice(b.left,b.left+b.w)):null;
}
// Dihedral transforms and spatial supports.
ops.id=s=>copy(s.g);
ops.rot90=({g,h,w})=>make(w,h,(y,x)=>g[h-1-x][y]);
ops.rot180=({g})=>g.map(r=>r.slice().reverse()).reverse();
ops.rot270=({g,h,w})=>make(w,h,(y,x)=>g[x][w-1-y]);
ops.flipX=({g})=>g.map(r=>r.slice().reverse());
ops.flipY=({g})=>copy(g).reverse();
ops.transpose=({g,h,w})=>make(w,h,(y,x)=>g[x][y]);
ops.anti=({g,h,w})=>make(w,h,(y,x)=>g[h-1-x][w-1-y]);
ops.crop=({g})=>cut(g,bounds(g,Boolean));
ops.trim=({g,h,w})=>h>2&&w>2?g.slice(1,-1).map(r=>r.slice(1,-1)):null;
ops.edge=({g,h,w})=>make(h,w,(y,x)=>y&&x&&y<h-1&&x<w-1?0:g[y][x]);
ops.center=({g,h,w})=>cut(g,{top:(h-1)>>1,left:(w-1)>>1,h:h%2?1:2,w:w%2?1:2});
ops.background=({g,h,w,mode})=>make(h,w,(y,x)=>g[y][x]===mode?0:g[y][x]||mode);
ops.mask=({g,h,w})=>make(h,w,(y,x)=>+!!g[y][x]);
ops.empty=({g,h,w})=>make(h,w,(y,x)=>+!g[y][x]);
ops.swap=({g,h,w,colors:c})=>c.length===2?make(h,w,(y,x)=>g[y][x]===c[0]?c[1]:c[0]):null;
for(const k of ['common','rare']){
 ops[k]=s=>s[k]?[[s[k]]]:null;
 const suffix=k==='common'?'Common':'Rare';
 ops['keep'+suffix]=s=>s[k]?make(s.h,s.w,(y,x)=>s.g[y][x]===s[k]?s[k]:0):null;
 ops['crop'+suffix]=s=>s[k]?cut(s.g,bounds(s.g,v=>v===s[k])):null;
}
ops.mode=s=>[[s.mode]];
ops.palette=s=>s.fg.length?[s.fg.slice()]:null;
ops.strip=s=>{
 const n=s.w*s.h-s.counts[0];
 return n&&n<=limit?[Array.from(s.flat).filter(Boolean)]:null;
};
ops.bars=({fg,counts})=>make(fg.length,counts[fg[0]]||0,(y,x)=>x<counts[fg[y]]?fg[y]:0);
ops.countRows=({g,h,w})=>{
 const n=g.map(r=>r.reduce((v,k)=>v+!!k,0));
 return make(h,w,(y,x)=>+(x<n[y]));
};
// Coverage, scaling, reflection and repetition.
for(const k of [2,3]){
 ops['zoom'+k]=({g,h,w})=>make(k*h,k*w,(y,x)=>g[Math.floor(y/k)][Math.floor(x/k)]);
 ops['tile'+k]=({g,h,w})=>make(k*h,k*w,(y,x)=>g[y%h][x%w]);
 ops['shrink'+k]=({g,h,w})=>h%k||w%k?null:make(h/k,w/k,(y,x)=>g[y*k][x*k]);
}
ops.stretchX=({g,h,w})=>make(h,w*2,(y,x)=>g[y][x>>1]);
ops.stretchY=({g,h,w})=>make(h*2,w,(y,x)=>g[y>>1][x]);
ops.repeatX=({g,h,w})=>make(h,w*2,(y,x)=>g[y][x%w]);
ops.repeatY=({g,h,w})=>make(h*2,w,(y,x)=>g[y%h][x]);
ops.mirrorX=({g,h,w})=>make(h,w*2,(y,x)=>g[y][x<w?x:2*w-x-1]);
ops.mirrorY=({g,h,w})=>make(h*2,w,(y,x)=>g[y<h?y:2*h-y-1][x]);
ops.mirror=({g,h,w})=>make(h*2,w*2,(y,x)=>g[y<h?y:2*h-y-1][x<w?x:2*w-x-1]);
ops.stamp=({g,h,w})=>make(h*h,w*w,(y,x)=>g[Math.floor(y/h)][Math.floor(x/w)]?g[y%h][x%w]:0);
ops.compress=({g,h,w})=>{
 const ys=[],xs=[];
 for(let y=0;y<h;y++)if(!y||g[y].some((k,x)=>k!==g[y-1][x]))ys.push(y);
 for(let x=0;x<w;x++)if(!x||g.some(r=>r[x]!==r[x-1]))xs.push(x);
 return make(ys.length,xs.length,(y,x)=>g[ys[y]][xs[x]]);
};
// Segment by connectivity. Component indices refer to the original grid.
const cross=[[0,1],[0,-1],[1,0],[-1,0]],diagonal=[[1,1],[1,-1],[-1,1],[-1,-1]];
const all=cross.concat(diagonal);
function regions(s,kind){
 if(s[kind])return s[kind];
 const {h,w,flat}=s,seen=new Uint8Array(h*w),groups=[];
 const dirs=kind==='diag'?all:cross;
 for(let i=0;i<flat.length;i++){
  const color=flat[i];
  if(seen[i]||(kind==='void'?color:!color))continue;
  const cells=[i];seen[i]=1;
  let top=h,left=w,bottom=0,right=0,rim=0,mixed=false;
  for(let ix=0;ix<cells.length;ix++){
   const at=cells[ix],y=Math.floor(at/w),x=at%w;
   top=Math.min(top,y);bottom=Math.max(bottom,y);
   left=Math.min(left,x);right=Math.max(right,x);
   for(const [dy,dx] of dirs){
    const yy=y+dy,xx=x+dx;
    if(yy<0||yy>=h||xx<0||xx>=w)continue;
    const j=yy*w+xx,v=flat[j];
    if(kind==='void'&&v){if(rim&&rim!==v)mixed=true;rim=v;continue;}
    if(seen[j]||(kind==='color'?v!==color:kind!=='void'&&!v))continue;
    cells.push(j);seen[j]=1;
   }
  }
  groups.push({cells,top,left,w:right-left+1,h:bottom-top+1,
   inside:top>0&&bottom<h-1&&left>0&&right<w-1,rim:mixed?0:rim});
 }
 s[kind]=groups;
 return groups;
}
function pick(s,kind,large){
 const items=regions(s,kind);
 let best;
 for(const p of items)if(!best||(large?p.cells.length>best.cells.length:p.cells.length<best.cells.length))best=p;
 return best;
}
function isolate(s,p,full=false){
 if(!p)return null;
 const out=full?make(s.h,s.w):make(p.h,p.w);
 for(const i of p.cells)out[Math.floor(i/s.w)-(full?0:p.top)][i%s.w-(full?0:p.left)]=s.flat[i];
 return out;
}
for(const [name,large] of [['largest',true],['smallest',false]]){
 ops[name]=s=>isolate(s,pick(s,'touch',large));
 ops[name+'Color']=s=>isolate(s,pick(s,'color',large));
 ops[name+'Diag']=s=>isolate(s,pick(s,'diag',large));
 ops[name+'Box']=s=>cut(s.g,pick(s,'touch',large));
 ops[name+'Mask']=s=>isolate(s,pick(s,'touch',large),true);
}
ops.objects=s=>{
 const parts=regions(s,'touch');
 return make(1,parts.length,(_,x)=>s.flat[parts[x].cells[0]]);
};
ops.specks=s=>{
 const out=make(s.h,s.w);
 for(const p of regions(s,'touch'))if(p.cells.length===1)out[p.top][p.left]=s.g[p.top][p.left];
 return out;
};
ops.clean=s=>{
 const out=copy(s.g);
 for(const p of regions(s,'touch'))if(p.cells.length===1)out[p.top][p.left]=0;
 return out;
};
ops.holes=s=>{
 const out=make(s.h,s.w);
 for(const p of regions(s,'void'))if(p.inside)for(const i of p.cells)out[Math.floor(i/s.w)][i%s.w]=1;
 return out;
};
ops.fill=s=>{
 const out=copy(s.g);
 for(const p of regions(s,'void'))if(p.inside)for(const i of p.cells)out[Math.floor(i/s.w)][i%s.w]=p.rim||s.common;
 return out;
};
// Boolean comparison of two halves. Odd lengths omit the central divider.
for(const axis of ['X','Y']){
 const horizontal=axis==='X';
 for(const [name,fn] of Object.entries({
  or:(a,b)=>+(!!a||!!b),and:(a,b)=>+(!!a&&!!b),xor:(a,b)=>+(!!a!==!!b),
  nor:(a,b)=>+(!a&&!b),diff:(a,b)=>+(!!a&&!b),over:(a,b)=>a||b,
  head:a=>a,tail:(_,b)=>b
 })){
  ops[name+axis]=({g,h,w})=>{
   const hh=horizontal?h:h>>1,ww=horizontal?w>>1:w;
   return make(hh,ww,(y,x)=>fn(g[y][x],g[y+h-hh][x+w-ww]));
  };
 }
}
function pack({g,h,w},rows,end){
 const out=make(h,w),lines=rows?h:w,n=rows?w:h;
 for(let i=0;i<lines;i++){
  let target=0;
  for(let j=0;j<n;j++){
   const at=end?n-1-j:j,v=rows?g[i][at]:g[at][i];
   if(!v)continue;
   const to=end?n-1-target:target;
   if(rows)out[i][to]=v;else out[to][i]=v;
   target++;
  }
 }
 return out;
}
ops.left=s=>pack(s,true,false);
ops.right=s=>pack(s,true,true);
ops.up=s=>pack(s,false,false);
ops.down=s=>pack(s,false,true);
function connect({g,h,w},horizontal,vertical){
 const out=copy(g);
 if(horizontal)for(let y=0;y<h;y++){
  let prev=-1;
  for(let x=0;x<w;x++)if(g[y][x]){
   if(prev>=0&&g[y][prev]===g[y][x])for(let j=prev+1;j<x;j++)out[y][j]=g[y][x];
   prev=x;
  }
 }
 if(vertical)for(let x=0;x<w;x++){
  let prev=-1;
  for(let y=0;y<h;y++)if(g[y][x]){
   if(prev>=0&&g[prev][x]===g[y][x])for(let j=prev+1;j<y;j++)out[j][x]=g[y][x];
   prev=y;
  }
 }
 return out;
}
ops.bridgeX=s=>connect(s,true,false);
ops.bridgeY=s=>connect(s,false,true);
ops.bridge=s=>connect(s,true,true);
ops.reflectX=({g,h,w})=>make(h,w,(y,x)=>g[y][x]||g[y][w-1-x]);
ops.reflectY=({g,h,w})=>make(h,w,(y,x)=>g[y][x]||g[h-1-y][x]);
ops.reflect=({g,h,w})=>make(h,w,(y,x)=>g[y][x]||g[y][w-1-x]||g[h-1-y][x]||g[h-1-y][w-1-x]);
function grow({g,h,w},directions){
 const out=copy(g);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(g[y][x]){
  for(const [dy,dx] of directions){
   const yy=y+dy,xx=x+dx;
   if(yy>=0&&yy<h&&xx>=0&&xx<w&&!out[yy][xx])out[yy][xx]=g[y][x];
  }
 }
 return out;
}
ops.grow=s=>grow(s,cross);
ops.growDiag=s=>grow(s,diagonal);
ops.dilate=s=>grow(s,all);
function inner({g,h,w},outline){
 return make(h,w,(y,x)=>{
  const inside=!!(y&&x&&y<h-1&&x<w-1&&g[y-1][x]&&g[y+1][x]&&g[y][x-1]&&g[y][x+1]);
  return inside!==outline?g[y][x]:0;
 });
}
ops.erode=s=>inner(s,false);
ops.outline=s=>inner(s,true);
const names=Object.freeze(Object.keys(ops));
function apply(name,grid){
 if(typeof name!=='string'||!Object.hasOwn(ops,name))return null;
 const s=inspect(grid);
 return s?ops[name](s):null;
}
const api=Object.freeze({names,apply});
if(typeof module!=='undefined'&&module.exports)module.exports=api;
else root.PipGridOps=api;
})(globalThis);
