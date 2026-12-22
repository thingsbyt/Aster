'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const {names,apply}=require('../pip-grid-ops');
const grid=s=>s.split('/').map(row=>[...row].map(Number));
function check(source,expected){
 const g=grid(source);
 for(const [op,answer] of Object.entries(expected))
  assert.deepEqual(apply(op,g),answer==null?null:grid(answer),op);
}
test('grid operations reject malformed inputs and do not dispatch inherited names',()=>{
 assert.ok(Object.isFrozen(names));
 assert.equal(new Set(names).size,names.length);
 for(const bad of [null,undefined,{},[],[[]],[[0],[1,2]],[[5.5]],[[10]],[[-1]],[[NaN]],
   [[null]],[[true]],[['1']],[[1],null],[new Array(2)],new Array(31).fill([1]),[new Array(31).fill(1)]]){
  assert.equal(apply('id',bad),null);
 }
 for(const bad of ['__proto__','toString','constructor','apply',null,['id'],{},0])
  assert.equal(apply(bad,[[1]]),null);
});
test('grid symmetries preserve rectangular geometry and copy the input',()=>{
 check('123/456',{id:'123/456',rot90:'41/52/63',rot180:'654/321',rot270:'36/25/14',
  flipX:'321/654',flipY:'456/123',transpose:'14/25/36',anti:'63/52/41',center:'2/5'});
 check('00000/02100/00400/00000',{crop:'21/04',trim:'210/040',edge:'00000/00000/00000/00000'});
 check('000/000',{crop:null,trim:null,largest:null,mode:'0',common:null,strip:null});
});
test('palette order, frequency and foreground strips are input-derived',()=>{
 check('2211/2052/9025',{background:'0011/0250/9205',mode:'2',common:'2',rare:'9',
  cropRare:'9',keepCommon:'2200/2002/0020',mask:'1111/1011/1011',empty:'0000/0100/0100',
  swap:null,bars:'22222/11000/55000/90000',palette:'2159',strip:'2211252925',countRows:'1111/1110/1110'});
 check('899/989',{swap:'988/898'});
 check('21/12',{mode:'2',common:'2',rare:'2'});
});
test('tiling, resampling, reflection and compression use both axes',()=>{
 check('10/23',{zoom2:'1100/1100/2233/2233',tile2:'1010/2323/1010/2323',
  stretchX:'1100/2233',stretchY:'10/10/23/23',repeatX:'1010/2323',repeatY:'10/23/10/23',
  mirror:'1001/2332/2332/1001',stamp:'1000/2300/1010/2323',shrink3:null});
 check('1144/1144/2255/2255',{compress:'14/25',shrink2:'14/25'});
 check('11/22/11',{compress:'1/2/1'});
});
test('color, contact and diagonal components have distinct boundaries',()=>{
 check('10000/02230/00030/00000/40400',{largest:'223/003',largestColor:'22',
  largestDiag:'1000/0223/0003',largestMask:'00000/02230/00030/00000/00000',
  smallest:'1',objects:'1244',specks:'10000/00000/00000/00000/40400',clean:'00000/02230/00030/00000/00000'});
 check('33333/30003/30203/30003/33333',{largest:'33333/30003/30003/30003/33333',
  largestBox:'33333/30003/30203/30003/33333',smallest:'2',holes:'00000/01110/01010/01110/00000',
  fill:'33333/33333/33233/33333/33333'});
 check('101/101/111',{holes:'000/000/000',fill:'101/101/111'});
});
test('odd and even panels split symmetrically without reading divider values',()=>{
 check('10903/20941',{orX:'11/11',andX:'00/10',xorX:'11/01',norX:'00/00',diffX:'10/00',
  overX:'13/21',headX:'10/20',tailX:'03/41'});
 check('10/20/03/41',{orY:'11/11',andY:'00/10',xorY:'11/01',norY:'00/00',diffY:'10/00',
  overY:'13/21',headY:'10/20',tailY:'03/41'});
 check('1',{headX:null,tailY:null,orX:null,xorY:null});
});
test('packing, gap closure, reflection and neighborhood morphology preserve previously occupied cells',()=>{
 check('102/003/104',{left:'120/300/140',right:'012/003/014',up:'102/103/004',down:'002/103/104',
  bridgeX:'102/003/104',bridgeY:'102/103/104',bridge:'102/103/104'});
 check('1001',{bridgeX:'1111'});
 check('100/000/000',{reflectX:'101/000/000',reflectY:'100/000/100',reflect:'101/000/101'});
 check('000/050/000',{grow:'050/555/050',growDiag:'505/050/505',dilate:'555/555/555'});
 check('555/555/555',{erode:'000/050/000',outline:'555/505/555'});
});
test('derived data is invalidated after an observation changes in place',()=>{
 const g=grid('101/111/111');
 assert.deepEqual(apply('holes',g),grid('000/000/000'));
 g[0][1]=1;g[1][1]=0;
 assert.deepEqual(apply('holes',g),grid('000/010/000'));
 g[0][1]=11;assert.equal(apply('holes',g),null);
 g[0].pop();assert.equal(apply('fill',g),null);
});
test('every primitive is bounded, deterministic, dependency free and non-mutating in Node and a browser context',()=>{
 const context=vm.createContext({});
 vm.runInContext(fs.readFileSync(require.resolve('../pip-grid-ops'),'utf8'),context);
 const other=context.PipGridOps;
 assert.deepEqual([...other.names],names);
 let state=7409;
 const draw=n=>((state=(Math.imul(state,1664525)+1013904223)>>>0)>>>4)%n;
 for(const [h,w] of [[1,1],[1,30],[30,1],[30,30],[6,7],[2,2],[3,4],[4,3],[16,16],[9,15],[21,5]]){
  const g=Object.freeze(Array.from({length:h},()=>Object.freeze(Array.from({length:w},()=>draw(2)?draw(10):0))));
  for(const name of names){
   const a=apply(name,g),b=apply(name,g);
   assert.deepEqual(a,b,name);
   assert.equal(JSON.stringify(other.apply(name,g)),JSON.stringify(a),name);
   if(a===null)continue;
   assert.ok(a.length>0&&a.length<=30&&a[0].length>0&&a[0].length<=30);
   for(const row of a){
    assert.equal(row.length,a[0].length,name);
    for(const x of row)assert.ok(Number.isInteger(x)&&x>=0&&x<=9,name);
   }
   const orig=b[0][0];a[0][0]=-1;
   assert.equal(b[0][0],orig,name);
   assert.equal(apply(name,g)[0][0],orig,name);
  }
 }
});
