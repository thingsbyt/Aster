'use strict';

// Quantities use base dimensions in order: length, mass, time, current, USD, EUR, GBP, CAD, AUD, JPY, CHF.
const scalar = value => [value,0,0,0,0,0,0,0,0,0,0,0];
const units = new Map(Object.entries({
  m:[1,1,0,0,0,0,0,0,0,0,0,0], mm:[.001,1,0,0,0,0,0,0,0,0,0,0], cm:[.01,1,0,0,0,0,0,0,0,0,0,0], km:[1000,1,0,0,0,0,0,0,0,0,0,0],
  kg:[1,0,1,0,0,0,0,0,0,0,0,0], g:[.001,0,1,0,0,0,0,0,0,0,0,0], s:[1,0,0,1,0,0,0,0,0,0,0,0], min:[60,0,0,1,0,0,0,0,0,0,0,0], h:[3600,0,0,1,0,0,0,0,0,0,0,0],
  A:[1,0,0,0,1,0,0,0,0,0,0,0], mA:[.001,0,0,0,1,0,0,0,0,0,0,0], N:[1,1,1,-2,0,0,0,0,0,0,0,0], kN:[1000,1,1,-2,0,0,0,0,0,0,0,0],
  Pa:[1,-1,1,-2,0,0,0,0,0,0,0,0], kPa:[1000,-1,1,-2,0,0,0,0,0,0,0,0], MPa:[1e6,-1,1,-2,0,0,0,0,0,0,0,0],
  J:[1,2,1,-2,0,0,0,0,0,0,0,0], W:[1,2,1,-3,0,0,0,0,0,0,0,0], kW:[1000,2,1,-3,0,0,0,0,0,0,0,0],
  V:[1,2,1,-3,-1,0,0,0,0,0,0,0], ohm:[1,2,1,-3,-2,0,0,0,0,0,0,0], Hz:[1,0,0,-1,0,0,0,0,0,0,0,0],
  USD:[1,0,0,0,0,1,0,0,0,0,0,0], EUR:[1,0,0,0,0,0,1,0,0,0,0,0], GBP:[1,0,0,0,0,0,0,1,0,0,0,0],
  CAD:[1,0,0,0,0,0,0,0,1,0,0,0], AUD:[1,0,0,0,0,0,0,0,0,1,0,0], JPY:[1,0,0,0,0,0,0,0,0,0,1,0],
  CHF:[1,0,0,0,0,0,0,0,0,0,0,1]
}));
// Soft dimensionless count and ratio units: accepted in expressions and output units without reserving common step names.
const softUnits = new Map(Object.entries({
  pct:scalar(0.01), percent:scalar(0.01),
  count:scalar(1), item:scalar(1), items:scalar(1),
  unit:scalar(1), units:scalar(1), pt:scalar(1), pts:scalar(1),
  seat:scalar(1), seats:scalar(1), each:scalar(1), ea:scalar(1)
}));
const hasAnyUnit = token => units.has(token) || softUnits.has(token);
const compatible = (a,b) => a.slice(1).every((v,i)=>v===b[i+1]);
function evaluate(tokens, results) {
  const stack=[];
  for(const token of tokens){
    // Only the infix parser creates comparison instructions. Postfix input
    // consists of strings, so "min" keeps its meaning as a time unit.
    if(typeof token==='object'){
      const {op,arity}=token;
      if(stack.length<arity)throw Error('Missing argument for '+op+'.');
      const args=stack.splice(-arity);
      if(!args.every(a=>compatible(a,args[0])))throw Error('Cannot compare quantities with different dimensions.');
      const compare=op==='min'?Math.min:Math.max;
      stack.push([compare(...args.map(a=>a[0])),...args[0].slice(1)]);
    }
    else if(units.has(token)) stack.push(units.get(token));
    else if(results.has(token)) stack.push(results.get(token));
    else if(softUnits.has(token)) stack.push(softUnits.get(token));
    else if(/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(token)) stack.push(scalar(Number(token)));
    else if(token==='u-'){
      if(stack.length<1) throw Error('Unknown reference or missing operand: '+token);
      const a=stack.pop();
      stack.push([-a[0],...a.slice(1)]);
    }
    else {
      if(!['+','-','*','/'].includes(token)||stack.length<2) throw Error('Unknown reference or missing operand: '+token);
      const b=stack.pop(), a=stack.pop();
      if(['+','-'].includes(token)){
        if(!compatible(a,b)) throw Error('Cannot add or subtract quantities with different dimensions.');
        stack.push([token==='+'?a[0]+b[0]:a[0]-b[0],...a.slice(1)]);
      } else {
        const sign=token==='*'?1:-1;
        stack.push([sign===1?a[0]*b[0]:a[0]/b[0],...a.slice(1).map((v,i)=>v+sign*b[i+1])]);
      }
    }
    if(!Number.isFinite(stack.at(-1)[0])) throw Error('Non-finite result.');
  }
  if(stack.length!==1) throw Error('Expression must leave one quantity.');
  return stack[0];
}
// A second, conventional notation supports inputs such as (12 V * 250 mA) * 90 s or -20 - 140/2.
function evaluateFormula(expression,results){
  if(typeof expression!=='string'||expression.length>400)throw Error('Use an expression up to 400 characters.');
  try{return evaluate(expression.trim().split(/\s+/),results);}catch(original){
    const tokens=expression.match(/(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|[A-Za-z][A-Za-z0-9_]*|[(),+*/-]/gi)||[];
    if(tokens.join('')!==expression.replace(/\s+/g,''))throw original;
    const output=[],ops=[];
    const priority={'+':1,'-':1,'*':2,'/':2,'u-':3};
    function operator(op){
      while(ops.length && ((op==='u-' ? priority[ops.at(-1)]>priority[op] : priority[ops.at(-1)]>=priority[op])))output.push(ops.pop());
      ops.push(op);
    }
    let operand=true;
    for(let i=0;i<tokens.length;i++){
      const token=tokens[i];
      if(operand&&(token==='min'||token==='max')&&tokens[i+1]==='('){
        ops.push({op:token,arity:1},'(');
        i++;
      }else if(token==='('){if(!operand)operator('*');ops.push(token);operand=true;}
      else if(token===')'||token===','){
        if(operand)throw original;
        while(ops.length && ops.at(-1)!=='(')output.push(ops.pop());
        if(!ops.length)throw original;
        const call=ops.at(-2);
        if(token===','){
          if(typeof call!=='object')throw original;
          call.arity++;
          operand=true;
          continue;
        }
        ops.pop();
        if(typeof call==='object'){
          if(call.arity<2)throw Error('Supply at least two arguments for '+call.op+'.');
          output.push(ops.pop());
        }
        operand=false;
      }else if(Object.hasOwn(priority,token)){
        if(operand){
          if(token==='-'){operator('u-');continue;}
          if(token==='+'){continue;}
          throw original;
        }
        operator(token);operand=true;
      }else{
        if(!operand){
          if(!hasAnyUnit(token))throw original;
          operator('*');
        }
        output.push(token);operand=false;
      }
    }
    if(operand||ops.includes('('))throw original;
    return evaluate(output.concat(ops.reverse()),results);
  }
}
function worksheet({steps}){
  if(!Array.isArray(steps)||!steps.length||steps.length>32) throw Error('Supply 1 to 32 steps.');
  const results=new Map(), rows=[];
  for(const {name,expression,unit:rawUnit} of steps){
    // Models may send the scalar identity as a number or its unit name.
    const unit=rawUnit===1||rawUnit==='dimensionless'?'1':rawUnit;
    if(!/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(name)||typeof name!=='string'||units.has(name)||results.has(name)) throw Error('Use a unique step name distinct from units.');
    try{
      const quantity=evaluateFormula(expression,results);
      if(typeof unit!=='string'||unit.length>100)throw Error('Invalid output unit.');
      const normalizedUnit=unit.trim()==='%'?'pct':unit;
      const unitTokens=normalizedUnit.match(/[A-Za-z]+|1|[*/()]/g)||[];
      if(unitTokens.join('')!==normalizedUnit.replace(/\s+/g,'')||!unitTokens.every(t=>hasAnyUnit(t)||['1','*','/','(',')'].includes(t)))throw Error('Unknown output unit.');
      const scale=evaluateFormula(unitTokens.join(' '),new Map());
      if(!compatible(quantity,scale)) throw Error('Result dimensions do not match '+unit);
      const value=quantity[0]/scale[0];
      if(!Number.isFinite(value)) throw Error('Conversion overflow.');
      rows.push({name,expression,value,unit});results.set(name,quantity);
     }catch(error){
      const why=error.message;
      const tip=why.startsWith('Unknown reference or missing operand')?
       ' Each call starts empty. Use numbers or earlier rows in this call ('+([...results.keys()].join(', ')||'none yet')+'). Put item names in row names only. Use unit "1" for plain numbers. Compare like quantities with min or max, e.g. min(5 min, 200 s).':
       ' Use unit "1" for plain numbers. Include units in quantities, e.g. (3 km) / (2 h). Compare like quantities with min or max, e.g. max(5 min, 200 s).';
      throw Error(name+' ('+String(expression).slice(0,400)+'): '+why+tip);
    }
  }
  return rows;
}
const tool={type:'function',function:{name:'calculate_quantities',description:'Compute a locally checked worksheet. Refer only to earlier rows in this call. Use unit "1" for plain numbers. Include units in quantities, e.g. (3 km) / (2 h). Use min or max for like quantities, e.g. max(5 min, 200 s). Postfix is also supported, e.g. {name:"load",expression:"2 kN *",unit:"N"}. Supported units include '+[...units.keys(),...softUnits.keys()].join(', ')+'. Check assumptions separately and compare an independent estimate when available.',parameters:{type:'object',properties:{steps:{type:'array',maxItems:32,items:{type:'object',properties:{name:{type:'string'},expression:{type:'string'},unit:{type:'string'}},required:['name','expression','unit'],additionalProperties:false}}},required:['steps'],additionalProperties:false}}};
module.exports={worksheet,tool};
