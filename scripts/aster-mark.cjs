'use strict';
// Single vector construction for the toolbar, app icon and task switcher.
const fs=require('fs'),z=require('zlib'),path=require('path');
const save=(n,b)=>fs.writeFileSync(path.join(__dirname,'..','assets','aster-icon'+n),b);
const colors=['#8de9cf','#80dfce','#75cbcc','#89bcd0','#92aacd','#aabbe9','#b2d7e4','#cff1db'];
const blade=[[0,-26],[7,-16],[3,-6],[-3,-6],[-5,-14]];
const polys=colors.map((hex,i)=>{const a=Math.PI*i/4;return {hex,rgb:hex.match(/\w\w/g).map(s=>parseInt(s,16)),points:blade.map(([x,y])=>[32+x*Math.cos(a)-y*Math.sin(a),32+x*Math.sin(a)+y*Math.cos(a)])};});
const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="15" fill="#10212a"/>'+polys.map(p=>'<polygon points="'+p.points.map(q=>q.map(n=>+n.toFixed(3)).join(',')).join(' ')+'" fill="'+p.hex+'"/>').join('')+'<circle cx="32" cy="32" r="3" fill="#ffcb81"/></svg>';
save('.svg',svg);
function inside(x,y,poly){
 let yes=false;
 for(let i=0,j=poly.length-1;i<poly.length;j=i++){
  const [u,v]=poly[i],[m,n]=poly[j];
  if((v>y)!==(n>y)&&x<(m-u)*(y-v)/(n-v)+u)yes=!yes;
 }return yes;
}
function color(x,y){
 if(Math.hypot(Math.max(0,Math.abs(x-32)-17),Math.max(0,Math.abs(y-32)-17))>15)return null;
 if(Math.hypot(x-32,y-32)<3)return [255,203,129];
 for(const p of polys)if(inside(x,y,p.points))return p.rgb;
 return [16,33,42];
}
function num(x){let t=Buffer.alloc(4);t.writeUInt32BE(x);return t;}
function chunk(k,b){let c=Buffer.concat([Buffer.from(k),b]);return Buffer.concat([num(b.length),c,num(z.crc32(c))]);}
function png(n){
 let raw=Buffer.alloc(n*(1+4*n)),o=0;
 for(let j=0;j<n;j++){o++;for(let i=0;i<n;i++){
  let a=0,r=0,g=0,b=0;
  for(let y=0;y<4;y++)for(let x=0;x<4;x++){
   const c=color((i+(x+.5)/4)*64/n,(j+(y+.5)/4)*64/n);
   if(c){a++;r+=c[0];g+=c[1];b+=c[2];}
  }
  raw[o++]=r/a||0;raw[o++]=g/a||0;raw[o++]=b/a||0;raw[o++]=Math.round(a*255/16);
 }}
 return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',Buffer.concat([num(n),num(n),Buffer.from([8,6,0,0,0])])),chunk('IDAT',z.deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
const sizes=[16,24,32,48,64,256],ico=Buffer.alloc(6+sizes.length*16),frames=[];
ico.writeUInt16LE(1,2);ico.writeUInt16LE(sizes.length,4);let pos=ico.length;
for(const [i,n]of sizes.entries()){
 const frame=png(n),o=6+16*i;save('-'+n+'.png',frame);frames.push(frame);
 ico[o]=ico[o+1]=n%256;ico.writeUInt16LE(1,o+4);ico.writeUInt16LE(32,o+6);
 ico.writeUInt32LE(frame.length,o+8);ico.writeUInt32LE(pos,o+12);pos+=frame.length;
}
save('.ico',Buffer.concat([ico,...frames]));save('-128.png',png(128));const full=png(512);save('-512.png',full);save('.png',full);
