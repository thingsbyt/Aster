'use strict';
const {SENSORY_CHANNELS,PIP_ACTIONS}=require('./unit-pip-habitat');
const {report}=require('./director-audit');
// Project the input layer down to its column norms. Do not send raw weights,
// text, recorded actions, tool arguments or replay tapes to the view.
function portrait(habitat){
  const h=habitat,m=h.mind,t=h.evaluateTurchinStage(),p=h.partridge;
  const weights=SENSORY_CHANNELS.map((name,i)=>({
    name,weight:Number(Math.sqrt(m.W1.reduce((sum,row)=>sum+Number(row[i]||0)**2,0)).toFixed(6))
  }));
  const recent=p.retrospectives.slice(-12).map(r=>({
    id:r.id,kind:r.taskKind,status:r.status,steps:r.runSteps||r.metrics?.totalSteps||0,replay:r.metrics?.totalSteps||0,full:!!r.runSteps,draftMisses:r.draftMisses||0,verified:r.verified??null,wakes:r.metrics?.wakeCount||0,
    friction:r.metrics?.frictionSteps||0,recovery:r.metrics?.recoverySteps||0,
    surprise:r.metrics?.meanSurprise??null
  }));
  const mode=h.mode;
  return {stage:t.stage,peak:p.turchinStage,mode,name:t.name,proof:t.metrics,next:t.nextRequirements,updates:m.totalUpdates,
    active:!!h.activeEpisode,sensors:weights,actions:PIP_ACTIONS.map((name,i)=>({name,samples:m.actionSamples[i]||0})),
    recent,supervision:report(h.director),alarms:h.immune.attacksNeutralized,quarantined:h.guardian.quarantined,
    lineage:h.passport.lineage_id,id:h.passport.thing_id,generation:h.passport.generation,
    chainValid:h.passport.verifyChain(),calibrated:h.evaluateGraduation().recommendProtector};
}
module.exports={portrait};
