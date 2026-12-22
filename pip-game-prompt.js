// Share the same text between the copy button and Aster's game builds.
(function(root){
'use strict';
const prompt=`Pip Arcade v1 for this HTML game
Keep the user's design and normal human controls. If compatible, make one offline HTML file with inline assets and scripts. It must work in a sandboxed srcdoc iframe without network, parent access or storage. If the user opts out or their requirements conflict, skip this integration.

Expose window.PipGame in the game document. Adapt this example to the actual game state and keys.
window.PipGame = {
  version: 1,
  controls: {left:'ArrowLeft', right:'ArrowRight', start:'Space', restart:'Space'},
  observe() { return {phase, outcome, score, health, player:{x,y,w,h},
    objects: visible.map(({kind,x,y,w,h,vx,vy}) => ({kind,x,y,w,h,vx,vy}))} }
}

Only map roles the game supports from left, right, up, down, action, start, restart, pause. Use real KeyboardEvent.code strings from ArrowLeft, ArrowRight, ArrowUp, ArrowDown, Space, Enter, Escape, KeyA through KeyZ, Digit0 through Digit9, ShiftLeft and ShiftRight. Listen for keydown and keyup on window, including simulated events. Show the bindings and make starting and restarting possible by keyboard.
observe() must synchronously return fresh plain data without side effects. Report phase as 'menu', 'playing', 'waiting' (countdowns and transitions with controls locked), 'paused' or 'over' and outcome as null until a 'win' or 'loss'. Score rises on success and health falls on damage. In team games, provide points for the controlled player's own score separately from team score. When visible, include actionReady (boolean availability), charge (0 to 1 while holding action) and reaction (boolean for a brief visible action prompt). Use finite numbers and omit unavailable signals. Always return an objects array, empty if needed, with up to 80 visible objects of kind 'goal', 'hazard', 'enemy' or 'ball'. Use board-relative x,y centers and w,h sizes in [0,1], origin top left, positive right and down. Use signed vx,vy in board units per second. Never expose secrets, future events, live references, privileged actions or an autoplay solution.
Check that keys change actual gameplay, keyup releases movement, observations match the screen and restarting resets the round. Report only checks actually run.`;

// Classify only the current user's build request. Page, draft and attachment
// contents never enter here. Aster defaults unspecified game builds to HTML.
function forRequest(input){
  if(typeof input!=='string')return '';
  const s=input.slice(0,16000).toLowerCase().replace(/\u2019/g,"'").replace(/\s+/g,' ');
  const target=/\b(?:games?|videogames?|platformer|endless runner|arcade shooter)\b/.exec(s);
  if(!target||s.includes('pip arcade v1 for this html game'))return '';
  if(/\b(?:no|without|skip|omit|exclude|avoid|disable|not for|do not|don't|never) (?:add(?:ing)? |include |use |support |integrate |enable |map |make (?:it )?compatible with )?(?:any |the |a )?(?:window\.)?(?:pip|pipgame|bots?|keyboard)\b/.test(s))return '';
  if(/\bc(?:\+\+|#)|\b(?:java|python|pygame|unity|unreal|godot|roblox|swift|rust|native app|terminal|console game|tabletop|printable|online multiplayer|matchmaking|server[- ]side|websockets?|(?:touch|mouse|pointer|gamepad)[- ]only)\b/.test(s))return '';
  if(/\b(?:android|ios|desktop app|mobile app)\b/.test(s)&&!/\b(?:html5?|browser|canvas|javascript)\b/.test(s))return '';
  // Artwork, articles and dashboards about games are independent deliverables.
  const before=s.slice(Math.max(0,target.index-72),target.index);
  const after=s.slice(target.index+target[0].length);
  if(/\b(?:website|page (?:about|for)|document of|blog post|article|walkthrough|review|tutorial|pitch|proposal|strategy guide|mockup|poster|logo|trailer|assets?|sprites?|soundtrack|cover art|catalog|portfolio|dashboard|scorecards?|leaderboard)\b/.test(before))return '';
  if(/^ (?:website|site|page|review|design document|plan|ideas?|guide|list|catalog|engine|editor|launcher|assets?|sprites?|logo|poster|trailer|art|soundtrack|tracker|dashboard|stats|scores?|leaderboard|controller|controls|menu)\b/.test(after))return '';
  const request=s.replace(/\bwrite\b/g,'create').replace(/\b(?:videogames?|games|platformer|endless runner|arcade shooter)\b/g,'game');
  return require('./defender-commitment').buildRequest(request)?prompt:'';
}
if(typeof module!=='undefined'&&module.exports)module.exports={prompt,forRequest};
else root.PipGamePrompt=Object.freeze({prompt});
})(globalThis);
