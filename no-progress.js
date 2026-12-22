class NoProgressTracker{
 constructor(){this.last='';this.count=0;}
 observe({key,expression,before,after}){if(JSON.stringify(before)!==JSON.stringify(after)){this.last='';this.count=0;return false;}const signature=JSON.stringify([key,expression,before]);if(signature===this.last)this.count++;else{this.last=signature;this.count=1;}if(this.count>=2){this.count=0;return true;}return false;}
 reset(){this.last='';this.count=0;}
}
module.exports={NoProgressTracker};
