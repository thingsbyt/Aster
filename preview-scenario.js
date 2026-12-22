function compilePreviewCode(value, { allowStatements = true, requireReturn = false, label = 'expression', maxLength = 1000 } = {}) {
  if (typeof value !== 'string' || !value.trim() || value.length > maxLength) {
    throw new Error(`${label} must be JavaScript under ${maxLength.toLocaleString()} characters.`);
  }
  try {
    new Function(`return (\n${value}\n);`);
    return { kind: 'expression', wrapped: `(\n${value}\n)` };
  } catch {}
  if (allowStatements) {
    try {
      new Function(value);
      if (requireReturn && !/\breturn\b/.test(value)) {
        throw new Error(`${label} contains multiple statements without a return value. Pass a single expression or include a return statement.`);
      }
      return { kind: 'statements', wrapped: `(()=>{\n${value}\n})()` };
    } catch (err) {
      if (requireReturn && /without a return value/.test(String(err?.message || ''))) throw err;
    }
  }
  throw new Error(`${label} must be valid JavaScript (an expression${allowStatements ? (requireReturn ? ' or a statement block with a return statement' : ' or a statement block') : ''}).`);
}

function buildScenario({ setup, step, observe, iterations = 1 }) {
  const compiledSetup = compilePreviewCode(setup, { allowStatements: true, requireReturn: false, label: 'setup', maxLength: 1000 });
  const compiledStep = compilePreviewCode(step, { allowStatements: true, requireReturn: false, label: 'step', maxLength: 1000 });
  const compiledObserve = compilePreviewCode(observe, { allowStatements: true, requireReturn: true, label: 'observe', maxLength: 1000 });
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 120) {
    throw new Error('Use 1 to 120 simulation steps.');
  }
  return `(()=>{try{${compiledSetup.wrapped};const __laterBefore=JSON.stringify((${compiledObserve.wrapped})??null);for(let __laterStep=0;__laterStep<${iterations};__laterStep++){${compiledStep.wrapped};}const __laterAfter=JSON.stringify((${compiledObserve.wrapped})??null);return JSON.stringify({ok:true,before:JSON.parse(__laterBefore),after:JSON.parse(__laterAfter),steps:${iterations}})}catch(e){return JSON.stringify({ok:false,error:String(e?.message||e).slice(0,500)})}})()`;
}

module.exports = { buildScenario, compilePreviewCode };
