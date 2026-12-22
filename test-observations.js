// Detect only a narrow, observable contradiction; no change is not proof of a bug.
function movementContradiction(text,probe){if(!probe||probe.changed!==false||!/^(?:Up|Down|Left|Right|W|A|S|D)$/i.test(probe.key))return false;return String(text||'').split(/[.!?\n;]+|,\s*(?:but|although)\b/i).some(s=>{if(/\b(?:did not|didn't|does not|doesn't|not|no|failed|unable|cannot|can't|unverified)\b/i.test(s))return false;return /\b(?:movement|player|character|ship|fighter|position|controls?)\b[\s\S]{0,80}\b(?:works?|working|advances?|moved|moves|responds?|successful)\b|\b(?:works?|working|advances?|moved|moves|responds?)\b[\s\S]{0,80}\b(?:movement|player|character|ship|fighter|position|controls?)\b/i.test(s)});}

function compareObservation(before,after){return JSON.stringify(before)===JSON.stringify(after)?'unchanged':'changed';}
module.exports={movementContradiction,compareObservation};
