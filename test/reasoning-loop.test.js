const test=require('node:test');const assert=require('node:assert/strict');const {reasoningLoop}=require('../reasoning-loop');const {buildSystemPrompt}=require('../system-prompt');
test('repeated speculative thinking is detected without flagging short text',()=>{const repeated=('Maybe the player was hit immediately but the initial invulnerability should have prevented it. Actually, wait. ' ).repeat(100);assert.equal(reasoningLoop(repeated),true);assert.equal(reasoningLoop('Maybe this is a bug.'),false);});
test('diverse long reasoning is not stopped merely for length',()=>{const diverse=Array.from({length:250},(_,i)=>`Step ${i} considers unique aspect ${i*1783} with values ${i*i} for this operation.`).join('\n');assert.equal(reasoningLoop(diverse),false);});
test('system prompt states verifiable work, permission, steering and testing boundaries',()=>{const prompt=buildSystemPrompt('{"userPreferences":"colorful"}');for(const word of ['Never claim an action','approved in Sites','user corrections','preview_evaluate','untested proposals','colorful'])assert.ok(prompt.includes(word),word);});

test('project guidance calls for an early small demo and draft recovery',()=>{const prompt=buildSystemPrompt('{}');assert.match(prompt,/simplest useful interactive version/);assert.match(prompt,/draft_search/);});

test('research guidance favors concise queries while preserving exact terms and constraints',()=>{const p=buildSystemPrompt('{}');assert.match(p,/concise natural keywords/);assert.match(p,/Retain exact phrases/);assert.match(p,/Do not silently change the user’s constraints/);});

test('trip planning asks for material missing information without inventing it',()=>{const p=buildSystemPrompt('{}');assert.match(p,/builtin-trip-planning/);assert.match(p,/missing trip length, budget or traveler categories/);assert.match(p,/never treat them as user decisions/);});

test('general task reasoning covers missing facts and proportionate questions across domains',()=>{const p=buildSystemPrompt('{}');assert.match(p,/Across all tasks/);assert.match(p,/missing facts could materially change the outcome/);assert.match(p,/ask_user pauses the task until answered/);assert.match(p,/Adapt to the task rather than applying a fixed checklist/);});

test('structured decision review stays lightweight, honest and proportional',()=>{const prompt=buildSystemPrompt('{}');for(const phrase of ['philosopher','planner',"devil's advocate",'simplifier','judge','not independent agents','do not invent agreement','skip it for routine requests'])assert.ok(prompt.includes(phrase),phrase);});
