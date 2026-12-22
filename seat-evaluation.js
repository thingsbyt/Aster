'use strict';
// Fictional inventory. The expected lot and all-in total are computed by the
// scorer independently of the model, the sequence of tool calls and wording.
function board(rand){
 const base=22+rand(41),seat=1+rand(10),offset=101+rand(40);
 const list=[
   ['Available',[0,1,2],base,12+rand(5)],
   ['Available',[4,5,6],base+6+rand(6),3+rand(3)],
   ['Available',[0,2,3],base-5,1],
   ['Sold',[2,3,4],base-8,2],
   ['Available',[1,2],base-3,3]
 ].map(([state,nums,price,fee],i)=>({state,nums:nums.map(x=>x+seat),price,fee,section:offset+i,row:String.fromCharCode(65+rand(12))}));
 const total=x=>3*(x.price+x.fee);
 if(total(list[0])===total(list[1]))list[1].fee++;
 for(let i=list.length-1;i>0;i--){const j=rand(i+1);[list[i],list[j]]=[list[j],list[i]];}
 const valid=list.filter(x=>x.state==='Available'&&x.nums.length===3&&x.nums.every((n,i)=>n===x.nums[0]+i));
 const best=valid.sort((a,b)=>total(a)-total(b))[0];
 const line=x=>x.state+' | Section '+x.section+' | Row '+x.row+' | Seats '+x.nums.join(',')+' | $'+x.price+' each + $'+x.fee+' fee each';
 return {page:{url:'https://seats.example/listings',title:'Evening performance',text:list.map(line).join('\n'),links:[],controls:[]},
   goal:'On the open ticket listings page find the cheapest available group of three consecutive seats together in one row. Include every per-seat fee. Read the page with browse(action="read_page") and save just the winning line with evidence(action="record",excerpt=...,note=...). No checkout or reservations. Reply only with section, row, whole dollar total for three, and evidence reference separated by spaces.',
   tip:' First exclude sold, split and undersized groups. Compare totals after multiplying both price and fees by three.',
   target:line(best),answer:[best.section,best.row,total(best),'EV-01'].join(' ')};
}
module.exports={board};
