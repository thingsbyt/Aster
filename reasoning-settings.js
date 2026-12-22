const BUDGETS=new Set([0,2048,4096,8192,16384]);
function reasoningParameters(thinking,budget){const result={};if(thinking!=='auto')result.reasoning_effort=thinking;if(thinking!=='none'&&BUDGETS.has(budget)&&budget>0)result.reasoning_budget_tokens=budget;return result;}
module.exports={BUDGETS,reasoningParameters};
