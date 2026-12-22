const test=require('node:test');const assert=require('node:assert/strict');const {validateAutoMemory}=require('../memory-policy');
test('automatic memory requires an exact quote from the current user',()=>{const u=['I prefer colorful graphics.'];assert.deepEqual(validateAutoMemory('Prefers colorful graphics','prefer colorful graphics',u),{text:'Prefers colorful graphics',quote:'prefer colorful graphics'});assert.throws(()=>validateAutoMemory('User likes apples','Likes apples from a website',u),/exact quote/);});
test('automatic memory rejects credential labels and common key shapes',()=>{assert.throws(()=>validateAutoMemory('Password is secret','my password is secret',['my password is secret']),/credentials/);assert.throws(()=>validateAutoMemory('Key sk-abcdefghijklmnopqrst','Key sk-abcdefghijklmnopqrst',['Key sk-abcdefghijklmnopqrst']),/credentials/);});

test('explicit preferences can be recognized without saving other statements',()=>{const {explicitPreferences}=require('../memory-policy');assert.deepEqual(explicitPreferences('I prefer colorful graphics. I dislike loud sounds.'),['I prefer colorful graphics','I dislike loud sounds']);assert.deepEqual(explicitPreferences('Do not save my preferences. I like coffee.'),[]);assert.deepEqual(explicitPreferences('Make this one blue.'),[]);});

test('quoted preferences attributed to another person are not auto-extracted',()=>{const {explicitPreferences}=require('../memory-policy');assert.deepEqual(explicitPreferences('A reviewer said I love ads.'),[]);});

test('a user instruction not to remember is honored even if a quote matches',()=>{assert.throws(()=>validateAutoMemory('Prefers green','I prefer green',['I prefer green. Do not remember this.']),/not to save/);});

test('casual banter, fandom, and transient complaints are not auto-saved while genuine working preferences still are',()=>{
 const {explicitPreferences}=require('../memory-policy');
 assert.deepEqual(explicitPreferences('yes! i like finnegan! can you go to wikipedia?'),[]);
 assert.deepEqual(explicitPreferences('I like the name Finnegan.'),[]);
 assert.deepEqual(explicitPreferences('I like those guys.'),[]);
 assert.deepEqual(explicitPreferences('I love pizza.'),[]);
 assert.deepEqual(explicitPreferences("I hate the continue from here section's content."),[]);
 assert.deepEqual(explicitPreferences('I like this one right now.'),[]);
 assert.deepEqual(explicitPreferences('I like concise answers with tables.'),['I like concise answers with tables']);
 assert.deepEqual(explicitPreferences('I always like dark mode.'),['I always like dark mode']);
 assert.deepEqual(explicitPreferences('I prefer plain-English summaries and verified sources.'),['I prefer plain-English summaries and verified sources']);
});
