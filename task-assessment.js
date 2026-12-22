// A small, reversible routing hint, not an objective difficulty score.
function assessTask(request,{failures=0,actions=0,stalled=false}={}){
 const text=String(request||'').trim();
 if(/\b(?:council|devil'?s advocate|multiple perspectives|all five perspectives)\b/i.test(text))return 'council';
 if(stalled||failures>=2||actions>=14)return 'deliberate';
 if(/\b(?:deep(?:ly)?|thorough(?:ly)?|comprehensive|long[ -]term|multi[ -]step|complex|difficult|hard|careful(?:ly)?|in[ -]depth|audit|investigate)\b/i.test(text))return 'deliberate';
 const goals=(text.match(/\b(?:research|investigate|compare|build|create|implement|verify|test|plan|find|search|evaluate|fix)\b/gi)||[]).length;
 if(goals>=3||/\b(?:research|investigate)\b[\s\S]{0,160}\b(?:build|implement|create|code)\b/i.test(text))return 'deliberate';
 if(/^(?:hi|hello|hey|thanks|thank you|what(?:'s| is)|who is|define|translate|summari[sz]e|calculate|how many)\b/i.test(text)&&text.length<200&&goals<2)return 'quick';
 return 'standard';
}
function singleShoppingRequest(request){const t=String(request||'');return /\b(?:find|recommend|show|get)\s+(?:me\s+)?(?:a|an|one)\b/i.test(t)&&/\b(?:under|budget|price|cost|cheap|priced)\b/i.test(t)&&!/\b(?:multiple|several|few|alternatives|compare|comparison|options|choices)\b/i.test(t);}
module.exports={assessTask,singleShoppingRequest};
