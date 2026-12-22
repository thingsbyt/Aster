'use strict';
const {parentPort,workerData}=require('node:worker_threads');
const P=require('./pip-field');
if(parentPort&&workerData?.operation==='discovery'){
 const {previous,seed,auto,at,shapes,recipe}=workerData;
 const result=P.round(previous,{seed,auto,at,shapes,recipe,spatial:true,curriculum:'explore',planning:true});
 parentPort.postMessage(result);
}
