class PreviewLoopGuard{
 constructor(){this.seen=new Map();}
 reset(){this.seen.clear();}
 observe(expression,value){const key=String(expression),v=JSON.stringify(value),old=this.seen.get(key);const count=old?.value===v?old.count+1:1;this.seen.set(key,{value:v,count});return count===3;}
 blocked(expression){return (this.seen.get(String(expression))?.count||0)>=4;}
}
module.exports={PreviewLoopGuard};
