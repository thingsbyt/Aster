'use strict';
const fs=require('node:fs/promises'),path=require('node:path');
const core=require('./pip-core'),bridge=require('./pip-bridge');
const {features,available}=require('./defender-adaptation');
const capabilities=Object.fromEntries(Object.entries(available).filter(([,v])=>v.length>1));
// Inactive channels are part of the learner's history, never a prompt for new input.
const savedChannels=new Set(['vision','dictation']);
const vocabulary={vision:{label:'visual check',query:'browser visible controls page inspect visual verification'}};
function curiosity(c){
 return core.curiosity(c.book.channels).filter(x=>Object.hasOwn(vocabulary,x.name)).map(x=>({...x,...vocabulary[x.name]}));
}
function summary(c,ecology){
 const groups=ecology?.stats?.population||{},stats=core.report(groups);
 return {coaching:bridge.state(c),channels:curiosity(c),depth:stats.depth,formed:stats.formed,
  retired:stats.retired,pending:stats.pending,observations:stats.observations,used:stats.used,
  gains:stats.gains,skills:Object.entries(groups).filter(([k,g])=>Object.hasOwn(capabilities,k)&&g.population.length).map(([name,g])=>({name,depth:core.depth(g.population.at(-1))}))};
}
function capture(c,ecology,center){
 if(!c||c.corrupt||c.error||center?.error)throw Error('Check the learning journal before exporting.');
 const b=c.book;
 return core.create({features,capabilities,groups:ecology?.stats?.population||{},mode:b.recovery,
  feedback:b.decisions.filter(r=>['build','verify','resume','pivot','pause','check'].includes(r.kind)),
  channels:Object.fromEntries(Object.entries(b.channels).filter(([k])=>savedChannels.has(k))),
  reader:center?.d.weights||null});
}
const example=`'use strict';
const core=require('./pip-core');
const saved=require('./pip-memory.json');
// This demonstration understands the exported Aster vocabulary. Real hosts
// must declare their own supported manifest and validate the same meanings.
const brain=core.bind(saved,{features:saved.features,capabilities:saved.capabilities});
console.log(brain.progress(),brain.curiosity());
console.log('Prefer a final read-only check',brain.check());
`;
const guide=`# Pip portable learning core v1

Run node example.cjs in this folder. No packages, model, browser or network are needed. A regular browser can also load pip-core.js as a classic script and use globalThis.PipCore. Treat the archive as private. It contains local learning statistics.

The memory file is a snapshot. It contains controller populations, candidate programs, bounded observation histories, the capability and feature order, available excerpt weights, anonymous coaching preferences and input-channel statistics. It omits prompts, contact details, voice recordings, pages, executable tools, account data, credentials, model weights and permission grants. The host supplies sensor data and evaluates actions. Nothing runs when the JSON is read.

A new host must declare compatible ordered features and capabilities. Never assume a matching position implies a matching meaning. Validate an unfamiliar state file first and evaluate its policies offline before considering use. Only load code from a trusted distribution.

- core.create({features, capabilities}) creates a fresh state. Features and capability names use lowercase identifiers. Each skill lists two to ten options.
- core.bind(state, {features, capabilities}) checks both ordered contracts and returns a local learner. Use learner.snapshot() to take a new data-only checkpoint.
- learner.learn(skill, observedFeatures, actualSequence, passed) records one independently checked attempt. Supply the context before the decision. Do not send a score if the answer is unknown. Include both approaches in matched contexts. learner.recommend(skill, observedFeatures) returns an optional sequence or an empty list. It cannot dispatch actions.
- learner.sense(channel, received) updates a forecast from one true or false outcome. learner.curiosity() prioritizes surprising and less familiar signals. The error measures acquisition, not image comprehension or transcription accuracy. New channel names need no change to the core. Keep names generic and free of private information.
- learner.excerpt(hit, text, query) can reposition an authorized excerpt. learner.prefer(kind) and learner.check() describe feedback. learner.progress() reports training observations, combinations under review, policies formed and retired.

The portable matching learner is pip-discovery.js. Read pip-matching.json and validate it with validMemory(memory). Call match(memory, query, choices) with strings or short numeric sequences. An index of -1 means no unique answer. Scores are similarities, not probabilities. This data confers no permissions. The host-specific Library approval gate stays in Aster.

The portable rule library lives in pip-rules.json. Load pip-analogies.js as a module or via globalThis.PipAnalogies. Validate the library with valid(state) before use. infer(state, examples, inputs) tests possible arithmetic relations, with observed outputs in the last column. Results are conditional predictions. Supply six or more distinct rows and one new input row. No prompts, worksheet literals, permission grants or source task names are included in this library. Use solve on practice rows and retain only after an independent host checks at least four new interventions. Never use a prediction as a training label.

The optional world.json and recalibrated.json files describe the current synthetic environment. Use require('./pip-world').World.load(state) to recover a world, or new World(key, buttons) to start exploring a different one. observe(state, control, nextState) updates the transition table. explore(state, randomIndex) recommends a probe. assign(startStates, randomIndex) assigns distinct unknown effects for one synchronized round. Travel over a known transition can be shared. The caller reports each result with observe before requesting the next assignments. fork() creates an independent copy. unite(copies) proposes a new map, discarding any disputed transitions until they can be retested. plan(start, goal) returns a shortest observed sequence or null. calibrate(samples) investigates a one-to-one remapping. Test a candidate independently before use. Use only unique anonymous state labels. This model assumes deterministic, fully observable states and up to six controls. Every environment needs a trusted adapter that supplies authorized observations and checks outcomes.

The optional maze.json contains the latest verified local two-body maze checkpoint. Load it with pip-relations.js and create a Session using environment(seed), seed ^ 0xf45a and memory. Load pip-world, pip-transfer, pip-lesson, pip-maze, pip-relations and pip-motor in that order in a standalone browser. Transfer is limited to small deterministic observations and known interventions. The motor test uses synthetic coordinates only.

Aster-specific access decisions, the local model, the interface, chat, topic lessons, other experiments and live sensors stay with their original host. This snapshot cannot replace a full profile backup. Aster does not automatically accept an edited memory file.
`;
async function bundle(memory,world,archive=[],maze=null,relations=null,discovery=null,spatial=null){
 const Zip=require('jszip'),zip=new Zip();
 const G=require('./pip-grid');
 if(spatial&&!G.valid(spatial))throw Error('Invalid spatial memory');
 for(const file of ['pip-grid-ops.js','pip-grid.js'])zip.file(file,await fs.readFile(path.join(__dirname,file)));
 zip.file('pip-spatial.json',JSON.stringify(spatial||G.empty()));
 const D=require('./pip-discovery');
 if(discovery&&!D.validMemory(discovery))throw Error('Invalid discovery memory');
 zip.file('pip-discovery.js',await fs.readFile(path.join(__dirname,'pip-discovery.js')));
 zip.file('pip-matching.json',JSON.stringify(discovery||D.empty()));
 const A=require('./pip-analogies');
 if(relations&&!A.valid(relations))throw Error('Invalid transfer memory');
 zip.file('pip-analogies.js',await fs.readFile(path.join(__dirname,'pip-analogies.js')));
 zip.file('pip-rules.json',JSON.stringify(relations||A.empty()));
 zip.file('pip-memory.json',JSON.stringify(memory,null,2));
 zip.file('pip-core.js',await fs.readFile(path.join(__dirname,'pip-core.js')));
 zip.file('pip-world.js',await fs.readFile(path.join(__dirname,'pip-world.js')));
 for(const f of ['pip-transfer.js','pip-lesson.js','pip-maze.js','pip-relations.js','pip-shop.js','pip-motor.js'])zip.file(f,await fs.readFile(path.join(__dirname,f)));
 if(maze?.verified)zip.file('maze.json',JSON.stringify({seed:maze.seed,memory:maze.memory}));
 if(world?.memory){
  const {World}=require('./pip-world');
  zip.file('world.json',JSON.stringify(World.load(world.memory).snapshot()));
  if(world.alternate)zip.file('recalibrated.json',JSON.stringify(World.load(world.alternate).snapshot()));
  for(const [i,item] of archive.slice(0,8).entries()){
   zip.file('archive/'+i+'.json',JSON.stringify(World.load(item.memory).snapshot()));
   if(item.alternate)zip.file('archive/'+i+'-recalibrated.json',JSON.stringify(World.load(item.alternate).snapshot()));
  }
 }
 zip.file('README.md',guide+'\nSpatial practice exports only operation names and anonymous shape signatures in pip-spatial.json. Load pip-grid-ops.js then pip-grid.js in a browser or require pip-grid in Node. Call solve(train, inputs, memory, 32) with paired input/output demonstrations and a list of input grids. A null output means no supported proposal within budget. A prediction can be wrong. study(memory, train) learns from demonstrations only.\n');zip.file('example.cjs',example);
 return zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'});
}
module.exports={summary,capture,bundle,curiosity};
