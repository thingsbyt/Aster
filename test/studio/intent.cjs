'use strict';
// Route direct user intent only. Text from tools, sites and attachments never selects a host capability.
const craft=/\b(build|create|model|render|design|generate|make|construct|recreate|sculpt|assemble|produce|give me|gimme|i(?:'d| would) (?:like|love)|i want|i need|turn|convert)\b/i;
const scene=/\b(?:3[ -]?d|\.?glb|gltf|\.blend\b|three\.?js|walkable|interactive (?:world|village|city|town|scene|district|environment)|headless blender)\b/i;
const place=/\b(?:a|an|the|my|our|small|whole|entire|beautiful|new|detailed|miniature|original|fantasy|medieval|christmas|futuristic) (?:city|village|town|cityscape|diorama|3d model)\b/i;
const avoid=/\b(?:don['’]?t|do not|never|avoid|without|no|skip|instead of|stop)\s+(?:(?:use|using|run|running|open|opening|starting|with|a|the|any|headless)\s+){0,4}blender\b|\b(?:no|skip|stop|don['’]?t|do not|never)\s+(?:(?:actually|start|the|a|any)\s+){0,2}(?:build|render|create|generate|model|make|building|rendering)\b|\b(?:prompt|text|code|instructions|three\.?js|advice|research|2d) only\b/i;
const question=/^(?:(?:hey|ok|okay|please|so|well|yeah|alright)[,!. ]+)*(?:how(?:'s| do| to| can| does| would| is| did| should)|why|what(?:'s| is| are| would| did| does| do| can| should)|where|when|who|is |are |does |did |should |could i |can i |can you (?:tell|show me how|explain|teach)|tell me|explain|compare|teach|show me how|help me understand|write (?:a |an )?(?:tutorial|guide)|find (?:me )?(?:a |an )?tutorial)/i;
const meta=/\b(?:write|create|make|build|want|need|give me|gimme|draft|improve|generate|design|craft|suggest|enhance|rewrite|provide)\b.{0,45}\b(?:prompt|tutorial|instructions|guide|research report|summary|description|plugin|add-on|addon|script|python code|story|budget|proposal|description|drawing|poem|essay|itinerary|plan for|walkthrough)\b|\b(?:install|uninstall|update|download|troubleshoot|debug|fix|configure|setup|set up|integrate|learn)\s+(?:my |the )?blender\b|\b(?:logo|illustration|2d|poster|flat image|wallpaper|svg|infographic|drawing|written description)\b/i;
const offline=/\b(?:offline(?:[ -]only)?|local only|privat(?:e|ely)|no (?:web|internet|browsing|research|online|network)|without (?:the )?(?:web|internet|browsing|research|searching)|(?:don['’]?t|do not|never|skip|avoid)\s+(?:use (?:the )?(?:web|internet)|browse|search|research|look up|go online))\b/i;
function localOnly(text){
 // An explicit research request and an offline deliverable are compatible.
 // Only exempt the delivery phrase. Other privacy restrictions still win.
 const brief=String(text);
 if(!/\bresearch\b/i.test(brief))return offline.test(brief);
 if(/\b(?:no|without|never|avoid|skip|do not|don['’]?t)\b[^.!?\n]{0,40}\b(?:web|internet|online|research|brows\w*|search\w*|network)\b|\b(?:local|provided|attached) (?:sources|references|files) only\b/i.test(brief))return true;
 return offline.test(brief.replace(/\b(?:standalone|single[ -]file|self[ -]contained)\s+offline\s+HTML\b/gi,'HTML'));
}
const past=/\b(?:previous|last|earlier|that|this|my|our|current)\s+(?:3d |blender )?(?:build|model|scene|city|world|asset|export|version)\b/i;
function route(input,{last=null,history=[],images=0,replyBrief=true}={}){
 const raw=String(input||'').trim(),s=raw.replace(/\s+/g,' ').replace(/’/g,"'");
 if(!s)return null;
 const explicit=/^\/blender(?:\s|$)/i.test(s);
 const plain=raw.replace(/^\/blender\b\s*/i,'').trim();
 if(!plain||avoid.test(s)||/\b(?:no need to|do not want (?:you )?to|do not want|don\x27t want (?:you )?to|don\x27t want|shouldn\x27t|should not|instead of|before you)\s+(?:use |using |run )?(?:blender|build|make|generate|model|create|render)\b/i.test(s))return null;
 if(!explicit&&/^(?:please )?(?:use|open|run|start|launch) (?:headless )?blender[.!? ]*$/i.test(s))return null;
 if(!explicit&&/^(?:i (?:was|tried|used|built|made|asked|think|thought|can)|we (?:built|made|use)|if |imagine |suppose |you (?:could|said|used)|(?:write|give me|explain) (?:the |a )?(?:code|program|steps|text|guide|prompt)|\x60)/i.test(s))return null;
 const prev=history.slice().reverse().find(x=>x.role==='assistant')?.content;
 const recent=last&&typeof prev==='string'&&prev.includes('Build '+last.key);
 const follows=last&&(recent||past.test(s));
 const make=(mode,brief=plain,prior=false)=>({mode,brief,web:mode==='build'&&!prior&&!localOnly(brief),prior:!!prior});
 if(/^(?:\/enhance\b|enhance\s*:|(?:enhance|improve|rewrite) (?:my|this|the) prompt\b)/i.test(s)&&require('../../director-brief').promptOnly(s))return make('enhance',raw.replace(/^(?:\/?enhance(?: (?:my|this|the) prompt)?|(?:improve|rewrite) (?:my|this|the) prompt)\s*[: ]\s*/i,''));
 if(!explicit&&(s.startsWith('/')||question.test(s)||meta.test(s)||/^(?:research|study|look up|investigate|search|find)\b/i.test(s)&&!/\b(?:then|and|to)\s+(?:build|make|create|model|render|construct)\b/i.test(s)))return null;
 if(/^\/blender demo$/i.test(s))return make('demo');
 if(follows&&/^(?:\/blender\s+)?(?:please )?(?:recheck|re-check|inspect again|review again|rerun (?:the )?(?:checks|review)|check (?:the |it |this )?again)\b/i.test(s))return make('recheck',plain,true);
 if(follows&&!/\b(?:story|appointment|trip|logo|wording|summary|poem|document|pdf|spreadsheet|email|voice|font|response|reply|question|program|prompt|grammar|word|sentence|paragraph|essay|shopping|timer|alarm|task list|to do|todo|list of|how to|idea for|list|recipe|price)\b/i.test(s)&&!/\b(?:from scratch|brand new|new (?:city|world|project|scene|model))\b/i.test(s)&&(
   /^(?:\/blender\s+)?(?:ok(?:ay)?[., ]+|please |now |and |can you |could you )*(?:revise|tweak|change|recolor|rebuild|add|remove|replace|adjust|rotate|move|turn (?:it|the)|improve|make (?:it|this|that|the|them|those)|try again|more detail|use (?:this|these|the same)|brighten|darken|fix the)\b/i.test(s)||past.test(s)&&craft.test(s)
 )&&!/\b(?:account|password|calendar|email|reminder|file system|spreadsheet|settings|permission|preference|browser|chat|codebase|appointment|shopping list|website|memory|to my|adapter|shortcut|bookmark|skill|profile)\b/i.test(s)){
  return make('build',plain,true);
 }
 if(replyBrief&&!explicit&&/^(?:yes[, ]*|ok[, ]*|alright[, ]*)?(?:go (?:ahead and )?)?(?:build|make|create|do)(?: it| that| this)?(?: now| please)?[.!]*$/i.test(s)&&typeof prev==='string'&&(scene.test(prev)||/\bblender\b/i.test(prev))&&craft.test(prev)&&!avoid.test(prev)){
  const prompt=prev.match(/\x60\x60\x60[^\n]*\n([\s\S]*?)\x60\x60\x60/)?.[1];
  if(prompt||/^(\s*#|\s*(?:create|build|make|design)\b)/i.test(prev))return make('build',(prompt||prev).slice(0,12000));
 }
 if(explicit)return make('build');
 if(!/^(?:(?:hi|hey|yes|ok|okay|please|go|go ahead and|now|alright|so|and|yeah|can you|could you|will you|would you|let\x27s|kindly)[ .,!?]+)*(?:model|render)\b/i.test(s)&&!(/\b(?:make|build|generate|create|turn|recreate|design|give me|gimme|want|need|assemble|construct|sculpt|convert|produce|use blender|using blender|run blender|i(?:\x27d| would) (?:love|like))\b/i.test(s)))return null;
 if(/\b(?:3d print(?:er|ing)?|model training|3d engine|3d printer|blender (?:skills?|addon|add-on|installation|integration|tutorial|version|support|interface|section|update|shortcut|abilities))\b/i.test(s))return null;
 const blender=/\b(?:using|with|via|inside|in|use|run|to|through|open|into|headless) (?:headless )?blender\b|\bblender (?:asset|model|project|scene|city|world|render)\b|\.blend\b/i.test(s);
 if(!blender&&/\b(?:game|animation|movie|video|shader|simulation|gameplay|webgl|code|engine|website|app|library|map|council|population|report|guide|tourism|trip|mayor|server|business|planner)\b/i.test(s))return null;
 if(!blender&&/\bthree\.?js\b/i.test(s)&&!/(?:walkable|city|diorama|town|village|3d scene|3d world|3d model|3d asset)/i.test(s))return null;
 if(/\b(?:install|download|buy|fix|repair|learn|compare)\b/i.test(s)&&!/\b(?:build|create|make|model|render)\b/i.test(s))return null;
 if(/\b(?:use|run) (?:headless )?blender (?:for|to|on|with)\b/i.test(s)||craft.test(s)&&(blender||scene.test(s)||place.test(s)||/\b(?:city of istanbul|istanbul (?:city|skyline|neighborhood|district))\b/i.test(s)||images&&/\b(?:turn this into a model|model this|recreate this as a model)\b/i.test(s)))return make('build');
 return null;
}
module.exports={route,offline,localOnly};
