'use strict';
const {classify,score,requestedMethod}=require('./strategy-lab');
// Independent of whether a randomized trial was assigned. A plain conversation
// should neither unlock Director nor count as a failed browser verification.
function verification(text,kind,data){
  const {actions=[],gate={}}=data;
  if(data.status!=='completed')return false;
  if(data.declined||data.steers||data.unscored)return null;
  if(data.empty||data.cut||data.unsaved||data.flagged||data.drift||data.integrity||gate.regressed||
    gate.hasUnresolvedDefects||gate.remainingPlanSteps||gate.previewUnverified)return false;
  const family=classify(text,kind);
  if(family==='calculation')return score(family,{...data,requiredMethod:requestedMethod(text)});
  if(family)return score(family,data);
  if(!actions.length)return null;
  if(actions.some(a=>a.ok&&a.verified===true)||data.readback===true)return true;
  if(actions.some(a=>!a.ok)||data.executionFailed)return false;
  return null;
}
async function graduate(habitat,enabled,clean){
  if(!enabled||clean!==true||habitat?.mode!=='observe'||habitat.guardian?.quarantined||
    habitat.development?.graduatedAt||habitat.development?.recommendationDismissedAt||
    !habitat.evaluateGraduation?.()?.recommendProtector)return false;
  await habitat.setMode('protector');return true;
}
module.exports={verification,graduate};
