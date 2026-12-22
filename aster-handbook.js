'use strict';
// The desktop reader, offline manual and the assistant use the same instructions.
// Plain text only. No pages, chat data or external assets are loaded here.
(function(root,make){
  const book=make();
  if(typeof module==='object'&&module.exports)module.exports=book;
  else root.AsterHandbook=book;
})(globalThis,()=>{
const sections=[];
function topic(group,id,title,path,aliases,intro,steps,recovery,next,hub){
  sections.push({group,id,title,path,aliases,intro,steps,recovery,next,hub});
}
const first='Get started',doing='Work on a task',learn='Learning',trust='Access & privacy',support='Troubleshooting';
topic(first,'start','Your first task','Models / New chat','quick start getting started onboarding basics using Aster beginner tutorial walkthrough first run use Aster this app orientation basics',
  'Try a short task that needs no websites or files. You can check the answer yourself.',
  ['Start your model server. Open Models, type the local port, choose Find models and select the model ID. Choose Connect model. Preferences > Check controls verifies the local navigation links.',
   'Open New chat and ask for 18% of 250. Ask Aster to check it with the worksheet and show its work. The answer should be 45.',
   'Look for a calculation in the activity or task receipt. If you only got a text answer, check that Conversation only is off before testing tools.'],
  'You can read this guide before connecting. Press F1 in the Aster window, or type /help followed by a topic in the message box. No prompt goes to a model for that command.','models','models');
topic(first,'personal','Your private profile','Home / Initials','personalization name about me blurb private profile bio nickname password secret',
 'The home screen can greet you by name. Your private note stays inside the profile editor. Neither field is added to a prompt.',
 ['Select the circle at the top right or choose Your profile in the workspace.','Enter a name and an optional note. Keep credentials in a password manager or use the dedicated MCP token window.','Choose Save privately. Reopen the editor to update the note or choose Remove twice to erase the profile.'],
 'If secure storage is unavailable, Aster leaves the profile locked. Check the OS key store and sign in to the original account.','privacy');
topic(first,'skill-progress','Read the learning results','Director or Defender / Skills & evidence','skills learned gains progress metrics preferred testing trials promoted recovery comparison guidance evidence outcomes',
  'Open Director or Defender from Home or the workspace. Expand Skills & evidence. The counts come from local outcomes. They refresh when you open the panel and when a task ends.',
  ['In Defender, compare successful recoveries with the usual approach. A preferred tactic has repeated evidence within one profile. Practice tests and pilots appear separately. Filtering private text earns no skill credit.',
   'In Director, check which coordination methods have been tried. A clean finish means the task was verified, stayed on track and passed safety checks. Each completed comparison covers eight guided and eight usual runs.',
   'Shared Aster strategies show trials and promotions for the current model. Check the number of runs on each side. A promotion can be retired after weaker results.'],
  'An empty section means no corresponding results are recorded. Open the panel again after an eligible task. The dashboard does not run tests or call the model.','secret-protection');
topic(first,'copy-run','Copy a full run','Chat / Copy full run','transcript activity messages clipboard thinking checks copy full run share log export decision',
  'Copy full run combines the messages and activity available for this chat with visible draft code, tool outcomes, Director and Defender decisions, specialist work, verification results and saved evidence.',
  ['Open the chat. Select Copy full run beside Copy at the top. You can copy during a task.',
   'Paste into a trusted editor. Check for personal details before sharing. Visible model thinking can be included, even when folded.',
   'Copy before switching chats for the fullest timeline. Reopened chats include available saved messages, the last task, agent reports and evidence. The latest task retains up to 100 actions. Temporary thinking and activity are not reconstructed.'],
  'The button excludes private forms, unsent text, screenshots and raw tool payloads. Copied (partial) means the session exceeded 16,000 activity events. A privacy check may remove sensitive text or stop a copy. Your clipboard may be saved or synced by your operating system.','skill-progress');
topic(first,'setup','Install and launch Aster','Windows and macOS / Aster','setup install installation start aster launch dependency dependencies npm ci node electron runtime windows mac macos github zip bat open app source',
  'The Aster folder contains the browser. Your model runs in a separate program. The offline guide works before either one starts.',
  ['Close older copies first. Open the installed Aster app. To move computers, use Export Aster and Import Aster under Preferences. Workspace files and sign-ins stay on the original device.',
   'For a fresh clone or extracted ZIP, open a terminal next to package.json. With Node.js 24, run npm ci once, then npm start. On Windows you can use npm.cmd for both commands.',
   'Start your local inference server on port 8081. Aster retries while it warms up. If you chose another port, enter it in Models. Aster remembers your choice.'],
  'If the launcher asks for npm ci, check the installation output and that you are in the extracted folder. For an existing running copy, restart Aster after updating its files. You can leave the server running.','start','models');
topic(doing,'oversight','How Director and Defender check a task','Chat / Expand Defender','director defender supervision task checks verification evidence false claims checklist details correction coverage quality review revision education lessons follow-ups prompt edits',
 'Director tracks the current request. Defender checks for missing requirements and evidence, and can ask for a focused correction before delivery.',
 ['Expand the small checks row in chat. Observed means Aster detected that item. For example, a matching heading establishes coverage of a topic. It cannot establish the truth of the answer.',
 'Open means a check still needs evidence. If a site changes during a search, Director reads the current controls. When a visual route stalls, Defender asks for a different method. For pickup, check the store, quantity and readiness time together. A declined action stays declined. Review means a judgment needs attention.',
 'Edit the prompt by saying Add this to the prompt. Aster keeps the previous prompt in scope and edits it as text. Ask for an HTML draft when ready. A new draft invalidates measurements from older previews.'],
 'Reopen the conversation to review the latest saved checks. With adaptive learning enabled, successful evidence and revision recoveries can inform the next task in the same chat. Only local counters are used for these reminders.','studio','models');
topic(learn,'studio','Creating 3D work in this edition','Preferences / User guide','studio',
 'Blender execution is retired. Ask for an interactive HTML scene using built-in browser tools.',
 ['Open Preferences to see the available controls.','Choose Local model to check the active connection.','Open Inside Aster to inspect the current task.'],
 'For more detail, choose Show advanced controls from Preferences.','start');
topic(learn,'passports3d','Original designs and asset records','Preferences / User guide','passports3d',
 'The previous Blender asset editor is retired. Use project files and checkpoints to track original designs.',
 ['Open Preferences to see the available controls.','Choose Local model to check the active connection.','Open Inside Aster to inspect the current task.'],
 'For more detail, choose Show advanced controls from Preferences.','start');
topic(first,'models','Connect or change a model','Models / Find models','port ports model server switch models strata qwen ollama lm studio llama.cpp localhost endpoint api connect model model ID conversation only chat mode 8081',
  'Aster connects to a running local server using OpenAI-compatible Chat Completions or native Ollama.',
  ['Open Models with Ctrl+Shift+M. Enter a port such as 8081 for Strata, or a loopback API base ending in /v1.',
   'Choose Find models, pick the exact ID and select Connect model. Check the name above the conversation. Discovery alone leaves the previous selection in place.',
   'Choose Check abilities to test chat, a tool request and a simulated result. Use Conversation only for models without tool support. Choose Ollama native for /api or OpenAI compatible for /v1.'],
  'If the server has no model list, use Enter ID manually and supply its exact ID. Check abilities uses up to three test requests. It never runs a real tool.','connection','models');
topic(first,'session','Set session permissions','Session / Quick Session Settings','session settings sandbox python folder folders mount local folder session access approvals timer permission blocked prompt host folder read only local folders auto-save',
  'Session controls apply to the current app session. Closing Aster resets temporary grants.',
  ['Use Attach for selected files. For repeated reads, open Session next to Attach and choose Add folder in Local Folders. Choose only the folder you intend to share.',
   'Approve isolated Python permits runs across chat sandboxes for this session. Each run can use up to 4 GiB of address space, 120 seconds of CPU time and 180 seconds elapsed. Auto-save drafts affects only the sandbox. Host writes still need approval.',
   'Use Block new site prompts for an allowlist-only run. Read-only / no-login browsing restricts site interactions. The approval timer skips unanswered requests when time expires.'],
  'If a request keeps disappearing, change Approval timer to Off to wait for a decision. Reset all removes temporary session choices.','sites');
topic(doing,'research','Research with sources','Sites / Project / Evidence Log','research sources cite citations evidence log verify quote web browse internet citation research budget',
  'Keep the page, exact passage and claim together so you can audit the answer.',
  ['Choose Sites and approve only the domains you need. Read-only is a good default for reading public pages.',
   'Ask for a comparison using original sources, exact supporting passages in the Evidence Log and a link beside each claim. State any limits in the prompt.',
   'Review the passages in Project. Check that each source supports the conclusion. Sources & files in the top bar opens collected materials.'],
  'A page that opens may still lack the needed text. Ask for the specific missing fact and the page that blocked progress. Never treat a search snippet as confirmation.','export');
topic(doing,'build','Build and verify a file','New chat / Project / Preview','draft drafts interactive build HTML game javascript console preview test edit failed change not found version sandbox code files attach upload',
  'A working draft, a tested revision and an exported file are different milestones.',
  ['Describe the result and one observable test. For example, ask for a single HTML counter whose button changes zero to one.',
   'Ask Aster to preview the current draft, exercise the button and inspect console errors after the final edit. Keep the last working version available.',
   'Open Project to inspect the revision and the files. Save the desired revision to the sandbox or export a copy to your computer.'],
  'If an edit misses, ask Aster to read the current draft and check the exact quoted target before retrying. Changes in a rejected batch do not persist.','export');
topic(doing,'steer','Steer or stop a run','Composer / Stop / Stop all','stop all cancel pause interruption running task directions steer next turn now nudge stuck loops freeze timeout abort',
  'You can change direction while Aster works. Stopping a task cannot undo actions already completed.',
  ['While a task is active, send a short correction with Steer. If the live controls are visible, Next turn queues a change and Now requests immediate intervention.',
   'Choose Stop for this task. Stop all cancels local work and clears temporary grants. Both leave your shared inference server running.',
   'Review the last completed step before resuming. For a repeated failure, point to a working checkpoint or ask for a summary of what remains.'],
  'Windows server controls in Models are separate. They can stop a shared launcher and affect other applications. A stuck task usually only needs Stop.','export');
topic(doing,'export','Review, save and export','Project / Project Files','project project files export zip export files folder download save output evidence sources files workspace copy task receipt finished CSV saved revision',
  'Finish by checking the deliverable itself. A completed status can still include unverified claims.',
  ['Review the final answer, saved files and any unresolved checks. Open Sources & files to inspect collected artifacts.',
   'In Project, select the intended sandbox files or drafts in Project Files. Choose a folder or ZIP export, then confirm the destination.',
   'Open the exported copy outside Aster and exercise its main feature. Files opens the local workspace. Copy copies the conversation.'],
  'If the right file is missing, check which chat and draft revision you used. A sandbox save stays inside the project until you export it.','memory');
topic(doing,'memory','Manage memory and skills','Memory & skills / Working Style','what you like learned interests working style remember forget auto memory auto-memory memories preference memory & skills custom skills specialist ballot keep dismiss library context shelves',
  'Save preferences you want to carry into future chats. Keep one-off instructions in the current task.',
  ['Open Preferences > Memory and skills to review saved items, adjust Working Style or manage custom skills. Check the Auto-memory setting there.',
   'What you like holds editable interests. Your local model can suggest durable preferences from your own words. Check pending suggestions before keeping them, or add a topic manually.',
   'In the Unit view, Library holds reference material and lessons. Context shows what is in the current working context. Removing a context block leaves its original file intact.'],
  'If Aster keeps following an old preference, check saved memories, active skills, Working Style and the current chat before changing the model.','context');
topic(doing,'wiki','Search the Library and wiki','Preferences / Library & wiki','knowledge base books linked pages sources retrieval citations semantic search wiki notes',
 'Books are original sources. Wiki pages are linked notes written by your local model and reviewed before saving.',
 ['Add a book or open one and choose Build wiki. Send the draft to the connected model.','Review the proposed page and exact quotes. Open Pages for links, questions, conflicts and source details.','Search keywords or concepts. Use Check for pages that need attention and sources that still need coverage.'],
 'An unavailable semantic encoder leaves keyword search active. Update stale sources before reusing their pages.','memory');
topic(doing,'feeds','Follow RSS feeds','Home / Feeds','subscriptions rss atom latest feed reading news following refresh publishers',
  'Add public feeds by topic. A subscription only permits fetching that feed.',
  ['Choose Home > Feeds or Preferences > RSS feeds. Select a category or search and choose Add.','Read Latest or ask for news today. The model can refresh followed sources and choose dated stories. With no subscriptions it can select publishers for a one-time check.','Use Following to refresh or remove subscriptions. The feed cache clears on exit. News answers remain in chat. Story links use normal site permissions.'],
  'If a publisher is unavailable, check Following for its status. New site restrictions may block updates.','memory');
// The stored topic key and its position are part of the learning history.
topic(doing,'voice','Write a draft','Chat composer','text input typing paste speech microphone dictation',
  'Use the message box to type or paste a draft. This version has no built-in speech recognition.',
  ['Select the message box.','Type or paste your text.','Review the draft and select Send when you are ready.'],
  'If a draft needs a file, use Attach beside Team.','memory');
topic(doing,'context','Tune thinking and context','Settings / Composer / Context','thinking level reasoning budget maximum response length tokens kv cache context window context ceiling expand chat hide thinking specialist slot 1 tokens per second performance speed slow lag latency long chat',
  'Context is the amount of input and output the server can hold. The response limit caps an individual answer.',
  ['In Models, leave Context ceiling blank for automatic detection. Set it lower if the server reports more capacity than is actually available.',
   'In Settings, the main response length includes reasoning and the final answer. The Thinking selector changes effort where supported. Hide thinking changes only what you see.',
   'In Unit, inspect Tok and Context to see usage. Review staged context changes before applying them. Expand chat gives the conversation more space.'],
  'If responses end mid-sentence, check the output limit and reasoning budget. For a slow or crowded chat, start a new one with just the verified facts and required files.','benchmark');
topic(doing,'interrupt','Ask without stopping a build','Defender / Test an interruption','side question what skill interruption premature ending continue resume test an interruption',
  'Unit answers short questions like "which skill are you using?" from successful skill loads. Recognized progress questions can take a separate response before work resumes.',
  ['Ask "are you continuing?" to see the recorded status immediately. An open question stays open. Send changes separately. A clear stop, pause or cancel takes priority, including after a progress question.',
   'For a requested interactive build, Defender looks for a draft and any requested preview checks. It can issue one reminder per missing phase, up to two within the existing turn budget.',
   'With the model idle, choose Test an interruption. The model has two minutes to load a practice skill and supply button HTML after a question. The test never runs or saves that code.'],
  'A pass confirms the order of those actions only. Check the activity and latest preview for quality. A request for access, an explicit hold or a human check can still stop a real run.','steer','defender');
topic(learn,'self-study','Let Defender manage its own education','Defender / Evolution','curiosity shelve shelving library automatic study auto-study self study education pause learn unlearn observe',
  'No shelving needed. With Adaptive learning on, Defender records the subject of a recovery or a missed check. A pending lesson from the earlier version can become a question to test. Your existing Library stays separate.',
  ['Use Aster normally. Observe can study quietly. After two minutes without an Aster task, Defender can compare two approaches on fictional examples if the connected local model reports that it is idle.',
   'Open Defender, then Evolution and expand a subject to see why it came up, the idea being tested and its results. Six comparisons and six fresh checks are required before an idea can enter a live trial. Only Protector or Active with interventions enabled can apply it.',
   'Pause auto-study stops automatic comparisons and use of automatic tactics while keeping the journal. Resume auto-study turns them back on. Forget Defender learning clears the journal.'],
  'Automatic model practice has no daily limit unless you set one in Training under Advanced, Controls. Starting a task discards unfinished work. If the server cannot report when it is free, use manual practice or leave the question waiting.','genesis','defender');
topic(learn,'genesis','Run Genesis experiments and trials','Defender / Genesis','genesis director pilot holdout speed witness project recovery checkpoints tests trials evolution blank frames pair experiment',
  'The moving map follows the active task. Select Director for model timing, Defender for interrupted work or Witness for a preview check. The row of marks summarizes recent scored and unscored work on this profile.',
  ['In Project, inspect the current draft, matching saved bytes and possible file references. For a previous build, say continue in the same chat. A resumed build keeps its plan. A generic continuation cannot approve an action.',
   'Evolution offers a proposed strategy. With Adaptive learning enabled, start a budget of 1, 3, 6 or 12 pairs. Six discovery pairs and six separate confirmation pairs are required for a pilot. Only intervention mode can apply a pilot. New tasks interrupt practice.',
   'Choose Trials and run 8 checks before 100. The full course compares 48 fixed case pairs, plus four short interruptions. Copy the report before exiting. The course never trains strategies or clicks on public sites.'],
  'A flat preview calls for another look. Neither a varied image nor a clean console proves that a scene looks good. Missing model timings mean the corresponding measurement is unavailable. Forgetting Defender learning also clears the Genesis journal.','companion','defender');
topic(learn,'companion','Ask and guide Defender','Defender / Guide Defender','talk journal nickname next experiment practice pair what changed why this test chat with protector evidence reminders',
  'The moving portrait reflects observed actions. The three quick questions use local records and work during a task.',
  ['While idle, use Ask for a local model interpretation. The question, up to two earlier exchanges and a summary of recorded labels and counts go to the connected server. Leave this panel to clear the conversation here. Keep secrets out of questions.',
   'Choose Guide Defender for a nickname and practice focus. Run one pair compares two approaches on the same fictional task in random order. Practice affects future suggestions. Real task outcomes guide recovery reminders.',
   'Open Journal and evidence to inspect results. Adaptive learning in Protector or Active can favor one reminder after five clean results for each and a 15-point gap. It keeps testing both against the last 48 results.'],
  'Use Strategy lab to turn off Adaptive. Clear journal erases all model journals and keeps the nickname and focus. This does not erase model server logs, regular chats or other learning records.','interrupt','defender');
topic(learn,'lab','Understand a strategy trial','Strategy lab / Live trials','strategy lab strategy trials training adaptive self improvement self learning improve learn from feedback promote original only freeze winners baseline alternative holdout fisher regression no trials',
  'Strategy lab compares optional guidance with the original Unit policy on similar tasks. It updates local evidence without retraining the language model.',
  ['Open Strategy lab with Ctrl+Shift+L. Adaptive assigns eligible tasks in balanced pairs. Check the proof requirement, passed counts, runtime and token cost for each group.',
   'Promotion needs at least eight measured runs per side, a gain of at least 15 percentage points, a one-sided Fisher result at or below 0.05, and time and measured token cost within 1.5 times baseline.',
   'Freeze winners keeps promoted strategies and pauses new measurements. Original only bypasses this trial layer. A thumbs-down can veto a result. A thumbs-up alone cannot make it pass.'],
  'Ordinary conversation, stopped runs, steering and declined actions can leave a trial unscored. Model and adapter changes create different groups. Benchmark results stay separate.','defender','lab');
const mazeLesson="Training > Watch Pip starts the locked door game. Use Try solo and Try with memory to compare results. See brain lets you zoom, pan and select a node. Three explorers tests map transfer. Cursor uses a virtual file, and Shop tests pickup choices in fictional stores. Pip's growth > Watch learned run opens the last verified maze. These exercises cannot control a real checkout or mouse.";
topic(learn,'arena','Teach Aster and watch practice','Home / Arena or Habitat / Arena','pip arcade play html games drop keyboard score wiring starskiff arena game play visual bridge coach flight teach recording partner model training replay blind test preferences',
 'For HTML games choose Pip Arcade below Habitat. Select Let Pip play or drop a trusted offline game. Click the wiring diagram to expand it. Escape stops Pip. Make a game shows the optional PipGame interface. Game memory stays separate from desktop training. Arena connects observed events, your replay preferences and local model experiments. The flying character moves to a reporting role or a selected option. Idle movement is decorative.',
 ['Open Habitat and choose Arena. Teach compares six event types. Pick the moment you want highlighted first. Seven choices fit a ranking. Five unseen pairings test it. Remember keeps category pairs locally. Erase & reset removes them.',
  'Replay follows the latest task in this window. Select a highlight or use the full timeline. Alerts and task policy are independent of the ranking.',
  'Training shows Genesis activity. Enable Adaptive with a local tool model to run a partner comparison. The model proposes one tactic. Aster scores two attempts on the same fictional task. Refine on a new example using up to three previous results. Stop discards the pending pair. '+mazeLesson],
 'Partner trials stay in memory. Desktop Growth learns to rank handbook articles. Compare a question, inspect scores or restore the original ranking. The offline arena uses recorded trials. Neither edition trains model weights.','habitat');
topic(learn,'habitat','Watch the Habitat','Sidebar / Habitat','habitat live view watch defender director watcher navigator curiosity what do the colors mean replay animation pulses seed motion observed applied',
  'The teal figure shows Defender. The gold compass shows Director. The violet flower represents a possible lesson. The pool receives tool results.',
  ['Start a Unit task and select Habitat. Select a figure or its label for its most recent decision. The landscape moves for atmosphere. Pulses correspond to recorded events.',
   'Observed means the controller suggested a response. Applied means its control policy was enabled. Executed marks a recorded intervention. A returned tool result alone does not prove the task succeeded.',
   'Drag the timeline to inspect a decision or choose Play for a paced replay. Latest returns to the current event. Motion off freezes the scene. The view retains up to 240 events for the most recent task in this window.'],
  'A proposal is a candidate for review in Defender Observatory. Energy and clarity are controller estimates. Surprise measures prediction error. These values do not measure consciousness.','defender','defender');
topic(learn,'defender','Read Defender and its stages','Defender / Run history','defender pip protector mode active mode observe graduation calibration newborn turchin stage digital being sensor weights mind updates growth passport ID quarantine',
  'Defender is a local controller. The animated portrait reflects the magnitudes of its sensor weights. Mind updates count changes to this controller.',
  ['Choose Defender in the sidebar. Select a stage to explore Observe, Protect, Experiment, Anticipate and Direct. Selecting a stage only explains it.',
   'Inspect a sensor and select a history bar. Gold marks friction. Earlier runs show up to 48 replay steps. Use Save offline view for a private, interactive snapshot.',
   'Use Preferences and Show advanced controls to review Adaptive in Strategy lab. A calibrated, eligible observer needs a verified task. Active mode is manual.'],
  'If progress pauses, check the next requirement, manual mode, dismissed recommendations and quarantine in Defender Observatory. A paused or previously graduated profile may require a manual choice.','director','defender');
topic(learn,'ecology','Watch Defender specialists','Habitat / Ecology','ecology multiple defenders supervisor specialist passports attention recall roles Process Credential Browser Learning',
  'Defender can assign up to four short-lived specialists. Each works from event flags. They share the local controller design and use no extra language model.',
  ['Open Habitat and select Ecology. Select a role to see its origin, trigger, remaining observations and decision. Drag the timeline to revisit an event.',
   'Observe shows proposals. In Protector or Active the parent may add one recovery hint after two browser failures. Adaptive compares eligible tasks with and without the hint. A repeatedly failing service may get up to 15 extra seconds of cooldown within the existing limit.',
   'Recall pauses all specialists until you resume them. Clear history erases Ecology replay and aggregate results. Existing vault and service protections remain active.'],
  'Quiet is normal. Try the separate Aster_Ecology.html rehearsal to see safe examples. Each specialist retires after at most 90 seconds or at task end.','director');
topic(learn,'recovery','How Defender learns a recovery','Chat / Director + Defender','recovery swarm learning local specialists challenge baseline recall replication adaptive repeated errors fork controller Turchin',
 'When a check fails twice, Defender can assign temporary copies of its local controller to compare evidence, investigate a different check and challenge the proposal. A familiar problem can trigger an earlier comparison. If several buttons share a label, Aster can inspect the page automatically. It rechecks the visible match and existing permissions before the click. Sensitive fields can prevent inspection.',
 ['Choose Adaptive in Strategy lab. Observe can learn from completed work. Protector or Active can also suggest a permitted check. Study only keeps these suggestions silent.',
  'Expand Director + Defender in chat. Select a specialist to see its contribution and ID. These copies run locally, share no additional model slots and retire after the comparison.',
  'After a suggested check fails to resolve a problem, Explore can prefer a less tried observation. Two verified recoveries make an observed route eligible for a trial. Compare results with and without guidance. A recheck has to match the original target. New Blender designs can also test alternative numeric representations before asking the model again.'],
 'Choose Recall in Ecology to pause or Clear to erase the learned routes. Clearing learned routes keeps the reports in your chats. Unfamiliar problems can still require your help.','ecology');
topic(learn,'inquiry','Guide Defender learning','Habitat / Ecology / Inquiry','curiosity guided inquiry learning forecast reversal evolution adaptation signals baseline effort three steps adoption withdraw',
  'Defender compares three forecasts of whether action three will succeed. Each forecast uses only the first two actions. Predictions are separate from whole-task scores.',
  ['Open Inquiry and select Live between tasks. Choose Accuracy, Fewer steps or Study only. Study only keeps optional Ecology interventions silent.',
   'Select a pair of bars to inspect a batch of twelve eligible tasks. Grey shows the usual rate. The colored bar shows prediction error using the selected signal. Lower is better.',
   'Two qualifying batches can bring Learning in earlier on a difficult task. When the pattern reverses, Defender can withdraw it. Clear in Ecology removes its observations.'],
  'Empty results are normal for a new model. Scoring requires Adaptive mode, a clean host verdict and three or more actions with the same model configuration and task type.','ecology');
topic(learn,'director','Check Director decisions','Defender / Director checks','director checks decisions supervision holdouts cooldown mission guidance observatory decision log security log export csv fork fresh honeytoken slot-1 auditor drives trap radar defender observatory',
  'Director chooses optional approaches for a task. At stage 4, Defender can test whether that guidance helps.',
  ['Under Adaptive, roughly one in four eligible nonstandard recommendations uses standard guidance. Compare eight scored results per side within the same task family and model profile.',
   'A clear regression in verified outcomes, or a large time cost without better results, pauses optional guidance for eight measured opportunities. Permissions and safety checks stay in force.',
   'For the Security & Decision Log, click Defender in the live Unit status strip to open Defender Observatory. Filter the events and use the CSV export there. Review the file before sharing.'],
  'The sidebar Defender view shows development. The live Observatory contains detailed controls. For permissions such as Local Folders, use Session.','cartridges','defender');
topic(learn,'cartridges','Cartridges and portability','Preferences / User guide','cartridges partridge',
 'A cartridge packages learned strategies for another installation. The exchange interface is deferred.',
 ['Open Preferences to see the available controls.','Choose Local model to check the active connection.','Open Inside Aster to inspect the current task.'],
 'For more detail, choose Show advanced controls from Preferences.','start');
topic(learn,'adapters','LoRA routing in this edition','Preferences / User guide','adapters',
 'Aster connects to the model already served on the selected port. Per-task LoRA routing is retired.',
 ['Open Preferences to see the available controls.','Choose Local model to check the active connection.','Open Inside Aster to inspect the current task.'],
 'For more detail, choose Show advanced controls from Preferences.','start');
topic(learn,'benchmark','Benchmarks and evaluation','Preferences / User guide','benchmark',
 'Benchmarks compare strategies on repeatable tasks. They are development checks. The main interface shows results for your actual tasks.',
 ['Open Preferences to see the available controls.','Choose Local model to check the active connection.','Open Inside Aster to inspect the current task.'],
 'For more detail, choose Show advanced controls from Preferences.','start');
topic(learn,'practice','Test Aster on real tasks','Source folder / Start_Practice','real tasks test aster self test practice exams ticketmaster seats compare sites repeat regression',
  'Practice uses a separate local profile, including its own site permissions, chats and learning. The profile persists between launches. It uses the same local model server. Live sites can still see visits.',
  ['In a source copy, open Start_Practice.bat on Windows or Start_Practice.command on macOS. You can also run npm run practice after setup. Check the Practice label and confirm the selected model in Models. Select a challenge above the message box.',
   'Use a fresh chat per attempt. Choose Load prompt, review it and send it. Compare the result against Show check, then inspect Activity and the task receipt. A stopped or blocked run is a separate outcome.',
   'Repeat each task three times. Count verified answers, record elapsed time, and note any help you had to give. Change one model or setting at a time. For the ticket challenge, never log in, click seats, reserve or check out.'],
  'A matching ticket quantity only proves a filter changed. Compare the listings against the answer. An empty filtered list cannot establish a sellout. Practice keeps its own history on this computer.','benchmark','bench');
topic(trust,'sites','Choose what a site can do','Sites / Mass add sites','sites and approvals sites & approvals site approvals site permissions allow allowed website domain permission domains approve sites bulk import websites read-only search and fill full interactive include subdomains',
  'Use the narrowest permission that fits the task. A domain entry and its subdomains can cover different services.',
  ['Open Sites above the conversation. Paste a host or a line-separated list into Mass add sites. Review invalid entries and the subdomain checkbox.',
   'Read-only permits reading. Search & Fill adds field entry and selection. Full Interactive adds safe clicks. Sensitive actions still have separate approval checks.',
   'Review the count, choose Add sites and check the saved mode. Enable subdomains only for domains whose other hosts you also intend to include.'],
  'If a saved site still cannot interact, check the exact host and Session restrictions. A blocked third-party tracking request can be harmless when the main page works.','privacy');
topic(trust,'privacy','Understand browser privacy','Privacy / Browser protection','privacy tracking trackers fingerprinting client hints pixels web beacons ad blocker ads cookie cookies third party headers referrer ads blocked err_blocked_by_client links consent banner privacy signals gpc dnt hagezi filters',
  'The shield blocks likely tracking pixels, beacons and some session replay requests using request type, destination path and parameter names. It also isolates third-party cookies and cleans common click IDs. Counts refer to this session.',
  ['Open Privacy and click Inspect this tab. It shows up to 120 matching cookie names and flags, blocked destinations and cookie header counts for this host. Values stay out of the panel. Inspect again after navigation.',
   'Reduce device fingerprinting restricts detailed client hints and some page APIs. Reload after changing it. Workers, canvas, audio, your network address and signed-in accounts can still identify you. Optional HaGeZi Light updates contact jsDelivr weekly and reveal your network address to the CDN.',
   'If a payment panel is blank, look for a blocked provider frame and filtered cookies. A failed panel can also reflect browser compatibility. Use a trusted supported browser for checkout and review the final amount yourself. Keep global protections on.'],
  'A blocked ad alone does not diagnose a failed page. Check the main request and visible human checks. The panel cannot establish a site ban, read all server rules or clear cookies.','sites','privacy');
topic(trust,'secret-protection','Watch Defender protect a credential','Defender / Inside a decision','credential token vault secrets friction stalled services cut links malicious process isolate quarantine what can defender see security alert',
  'Before chat history or a model request, Defender checks credential formats, the vault and local language cues. When a browser result contains possible private data, Defender can withhold that field or page and continue with the remaining evidence. User messages and model requests still have separate checks. Fixed rules run even in Observe mode. Defender shows the last 120 supported events in this window. The decisions use fixed labels without prompts or secret values.',
  ['On Home or in the workspace, open Defender and select Test a phrase. Use made-up examples. The test clears what you typed and never sends a chat. Mark an overlooked pattern as private to raise caution for similar prompts.',
   'Only small group counters persist locally, encrypted. No training text, hashes or examples are saved. Harmless feedback can undo extra caution. Reset clears these lessons. Neither action can release a blocked message.',
   'After a lead-in that appears to introduce a secret, short replies in that chat may be held for 90 seconds. Sign in directly on the website. Do not paste secrets in chat or attachments.'],
  'Follow live opens the latest event. Revoke a leaked credential with its provider. Disconnecting MCP cannot revoke it. Text screening cannot recognize every encoding, image, password or external process. Never rely on it to make an untrusted local program safe.','mcp','defender');
topic(trust,'mcp','Manage external tools','Sites / MCP Servers','mcp tools github mcp personal access token pat secret vault password server stdio integration token key credentials local command',
  'MCP connects Aster to external tools. A local language model can still send information to an enabled remote tool.',
  ['Open Sites and select MCP Servers. Review the endpoint or local command, its permissions and the information it will receive.',
   'Save the service, choose Set secret, then open the private token window. Verify the exact destination. Keep tokens out of chat, URLs, files, browser fields and command arguments. Prefer read-only access.',
   'Enable the intended server for this session in Session. Review any write request before approving. Disable the server when finished.'],
  'If tools are missing, check that the server is enabled for this session and the model supports tools. Do not paste a token into chat to diagnose a connection.','session');
topic(support,'connection','Fix a connection problem','Models / Active connection','cannot connect failed connection not connected disconnected model missing no model list timeout error 404 400 server offline wrong port discovery tool rejected template issues troubleshoot wsl',
  'First check whether discovery, generation or a tool call failed. Each has a different fix.',
  ['If the list is empty, confirm the server is running on the chosen port and serves /v1/models. Use the port serving chat completions.',
   'If discovery works but generation fails, verify the selected ID. Try a short conversation with streaming off. Use Automatic format first and check the server log.',
   'If chat works but tools fail, check the tool template on your server. Conversation only lets you chat without tools. Turn it off again for agent tasks.'],
  'A manual ID skips discovery. A timeout alone cannot tell you whether the server is offline, busy or unreachable. Avoid stopping a server shared by other applications.','models','models');

topic(support,'defender-trace','Inspect a run with Defender','Chat / Defender','timeline activity evidence trace inspection needs attention regression earlier version reach quality intervention learning',
  'Open Defender in chat to see the checks for this task. Select a stage to read its last recorded update.',
  ['Choose Needs attention to focus on missing or unverified details. Choose All to restore the other checks.',
   'Open a scene feature for its evidence. Finding a subject or a path in the plan does not show that it looks or moves correctly.',
   'On a scene revision, Defender can keep the first export if a new problem appears. With learning enabled, repeated correction outcomes guide later checks in this chat.'],
  'The panel can only report checks Aster knows how to perform. Inspect the final file before relying on it.','verification');
topic(support,'verification','When a site asks for verification','Browser / Chat','recaptcha captcha blocked verification frames human ticketmaster one moment please browsing activity has been paused cookie seat map tickets',
  'Unit pauses when a page returns a recognized human check. It keeps the current tab open. You complete any challenge yourself.',
  ['Look at the check in the browser. If Sites blocked a supported frame, you can choose Allow verification frame for this tab, origin and task for up to ten minutes. The provider receives the request. Global site grants stay unchanged.',
   'Reload once if needed. Complete the check and choose Resume once the actual page is visible. Aster reads the page again before continuing. Cookie settings stay unchanged.',
   'If the page remains blocked, choose Save and pause. After four unsuccessful Resume checks or ten minutes, the handoff pauses. Review Sites and any session restrictions before continuing.'],
  'The temporary button requires a recent eligible reCAPTCHA frame. It cannot override an explicit domain restriction. A site can still refuse access. Listing pages alone do not verify seats.','privacy');
topic(support,'tools','When chat works but tools fail','Models / Session / Activity','no tools missing tools disabled tool calls cannot browse cant browse can t browse cannot use tools can t use tools browsing unavailable blocked actions permissions model refuses',
  'A text reply confirms chat works. Tools also need a compatible server, a profile that permits them and permission for the specific action.',
  ['Check Models. Turn off Conversation only and reconnect when the run finishes. If the server rejects tools, check its tool template before changing any permissions.',
   'Try the worksheet example from Your first task. Look for a calculation in the activity. A correct answer from the model alone cannot confirm a tool ran.',
   'If the worksheet works, inspect the blocked operation. Check Sites for that host, Session for restrictions or folders, and MCP Servers for external tools. Look for an expired approval.'],
  'If a website displays but interactions fail, check whether the site is read-only. Grant only the permission needed for the step you intend.','session','models');
topic(support,'shortcuts','Keyboard and quick help','Guide / F1','shortcuts keyboard f1 help tips tooltips help command offline find control here future paste drag drop theme escape',
  'Hover over a control or focus it with Tab. Press F1 for a guide to that part of Aster. These shortcuts work when the Aster interface has focus.',
  ['Ctrl+Shift+M opens Models. Ctrl+Shift+L opens Strategy lab. On a Mac keyboard, use Command in place of Ctrl.',
   'Enter sends a message. Shift+Enter starts a new line. Type /help privacy or /help adapters to read local instructions without sending a chat message.',
   'In the guide, type a keyword. Use the arrow keys and Enter to select a result. Escape clears the search first, then dismisses the guide.'],
  'If a web page is handling your keys, return focus to the Aster sidebar. The Guide button opens help with the mouse.','start');
const examples={
 start:'What is 18% of 250? Use the worksheet to verify it, show the calculation and flag any tool failure. Do not browse or create files.',
 research:'Use only the public pages on the site I specify. Find two claims about the same topic. For each, save a short supporting quote and the source URL in the Evidence Log. Tell me which parts you could verify. Ask me for the site and topic first.',
 build:'Build a single offline HTML counter. It should start at 0. Test that one click shows 1 and Reset returns it to 0. Check the preview console after your last edit. Tell me which revision passed and how to export it.',
 steer:'Pause before the next action. Summarize what you have verified, what is still missing and which step you would try next.',
 export:'List the project files you created, the latest tested revision, which checks passed and any remaining issues. Wait for me to choose what to export.'
};
for(const s of sections)if(examples[s.id])s.example=examples[s.id];
const byId=Object.fromEntries(sections.map(x=>[x.id,x]));
const clean=t=>String(t||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const stop=new Set('a an about am and any are as at be can could did do does for from get give have help how i in is it me my of on or please show tell that the this to use using what when where why will with would you your s'.split(' '));
const words=t=>[...new Set(clean(t).split(' ').filter(w=>w&&!stop.has(w)))];
// Shared UI, F1 and model navigation metadata. No user query routing.
const controlIndex=[
 ['library','wiki','Library & wiki','library|wiki|knowledge base','Preferences > Library & wiki',''],
 ['profile','personal','Your private profile','profile|private profile','Preferences > Your private profile',''],
 ['models','models','Local model','models|model settings|local models|model selector','Preferences > Local model',''],
 ['privacy','privacy','Privacy and trackers','privacy settings|trackers|tracking protection','Preferences > Privacy and trackers',''],
 ['sites','sites','Site permissions','sites|site settings|approved sites|site list|allowed sites','Preferences > Site permissions',''],
 ['mcp','mcp','MCP and encrypted credentials','mcp|mcp settings|mcp servers|encrypted credentials','Preferences > MCP and encrypted credentials',''],
 ['arena','arena','Training','arena|aster arena|flight school|training center','Home > Training or Habitat > Arena','Strategy lab (Ctrl+Shift+L) has the Learn and grow during idle time switch. Use Train continuously to run model-free practice while Aster is open. Train with local model also enables idle study for experiments after two quiet minutes. The model proposes challenges and reflects on measured results. Pip tests each proposal independently. Pause model design leaves the other switches on. Pause training stops the cycle. See experiments opens Exploration for the new challenges Pip tried and kept. Open Senses for recent progress and Planning for predictions. Progress can reach zero while Pip continues exploring. Use Teach Aster to pick a skill, optionally give an example and start a lesson. All lessons shows history. Advanced has the controls, live map, trials and detailed evidence.'],
 ['feeds','feeds','RSS feeds','rss|rss feed|feed reader|rss reader|feed subscriptions|rss subscriptions|feeds|feed panel|rss feed reader','Home > Feeds or Preferences > RSS feeds','Pick a category and click Add. Following manages subscriptions and Latest shows headlines.'],
 ['memory','memory','Memory and skills','memory|memories|saved memories|memory settings|memory skills|skills','Preferences > Memory and skills',''],
 ['defender','defender','Defender and learning','defender|learning settings|defender settings','Preferences > Defender and learning',''],
 ['guide','shortcuts','User guide','help|guide|help menu|manual','Preferences > User guide','F1 also opens the guide.'],
 ['interests','memory','What you like','interests|interest settings|learned interests|saved interests|likes|what i like','Preferences > Memory and skills > What you like','Add a topic, review suggestions or edit a saved interest.'],
 ['copy','copy-run','Copy full run','full copy|full run copy|copy everything|full transcript|copy entire run','Chat header > Copy full run, beside Copy','Copy before switching chats for the most complete timeline.'],
 ['session','session','Session','session settings|session permissions|quick session settings|python approval|python permissions|sandbox permissions','Chat composer > Session','Session settings reset when Aster closes. Team beside Attach starts two or three separate assignments. Use Specialists with an optional shared brief, or Web research with self-contained questions. Follow each in Agent activity. Concurrency depends on available model slots.'],
 ['tasks','start','Recent tasks','chat history|past chats|previous chats|recent chats','Home > Recent tasks',''],
 ['director','director','Director','director panel|director tab','Home > Director',''],
 ['options','start','Preferences','settings|app settings|preferences menu','Settings and privacy at the top right or Preferences in the workspace',''],
 ['project','export','Project','project panel|project files','Chat header > Project',''],
 ['files','export','Sources & files','sources and files|sources files|artifacts panel','Workspace toolbar > Sources & files','']
].map(([id,topic,label,aliases,path,hint])=>({id,topic,label,names:[clean(label),...aliases.split('|')],path,hint}));
function search(input){
 const q=clean(input).slice(0,240),tokens=words(q).filter(t=>!['aster','lumen'].includes(t));
 if(!tokens.length)return q&&words(q).some(w=>['aster','lumen'].includes(w))?[byId.start]:sections.slice();
 const needle=tokens.join(' ');
 const feature=controlIndex.find(c=>c.names.includes(q))?.topic;
 let best='';
 if(/\b(?:recaptcha|captcha|verification frame|one moment please|browsing activity has been paused)\b/.test(q))best='verification';
 else if(/\b(?:self study|auto study|shelving|shelve|education|curiosity)\b/.test(q)&&!q.includes('habitat'))best='self-study';
  else if(/\bhabitat\b/.test(q))best='habitat';
 else if(/\b(?:initial setup|install|installation|npm|launch|start aster|electron)\b/.test(q)&&!/\b(?:adapter|lora|model)\b/.test(q))best='setup';
 else if(/\b(?:getting started|how (?:do i |to )?use (?:this app|aster)|get started|first task)\b/.test(q))best='start';
 else if(/\b(?:tools? (?:missing|fail|disabled|unavailable|rejected)|(?:cannot|can t|won t|unable to) (?:use tools|browse|search)|no tools)\b/.test(q))best='tools';
 else if(/\b(?:connection (?:error|problem)|offline|disconnected|not (?:connected|connect)|can t connect|cannot connect|failed to connect|connection refused)\b/.test(q)&&!/\b(?:offline view|guide|export|html|offline file)\b/.test(q))best='connection';
 else if(/\b(?:slow|latency|tokens per second|truncated)\b/.test(q))best='context';
 else if(/\b(?:oversight|director and defender|task checks|missing requirements|checking a task|checklist|prompt edits)\b/.test(q))best='oversight';
 else if(/\bdirector\b/.test(q))best='director';
 else if(/\b(?:cartridges?|partridge|passport)\b/.test(q))best='cartridges';
 return sections.map(s=>{
   const key=clean(s.title+' '+s.path+' '+s.id+' '+s.aliases),tags=key.split(' '),title=clean(s.title).split(' ');
   const body=clean([s.intro,...s.steps,s.recovery].join(' ')).split(' ');
   let score=(' '+key+' ').includes(' '+needle+' ')?18:0;
   if(feature===s.id)score+=90;
   else if(!feature&&best===s.id)score+=45;
   if(tokens.includes(s.id))score+=4;
   for(const w of tokens){
     if(title.includes(w)||w===s.id)score+=9;
     else if(tags.includes(w))score+=6;
     else if(w.length>2&&tags.some(t=>t.startsWith(w)))score+=3;
     else if(body.includes(w))score+=1;
   }
   return {s,score};
 }).filter(x=>x.score>0).sort((a,b)=>b.score-a.score).map(x=>x.s);
}
function helpQuestion(text){
 const s=String(text||'').trim().replace(/[â€™]/g,"'");
 if(!s||s.length>1000||/https?:\/\/|^\s*(?:build|write|create|generate|summarize|translate|research|compare|draft|implement)\b/i.test(s))return false;

 const ask=/\b(?:how (?:do|can|to|does|is|are|should|would)|where (?:is|are|do|can)|what (?:is|are|does|do)|what's|why|explain|show me|help me|can (?:aster|lumen|i|you)|tell me about)\b/i.test(s)||s.endsWith('?');
 if(!ask)return false;
 if(/\b(?:an? aster|aster (?:flower|plant|species|seeds?|genus|family)|lumens? (?:per|output|to)|windows defender|microsoft defender|football defender|film director|movie director)\b/i.test(s))return false;
 if(/\b(?:aster|lumen)\b/i.test(s))return true;
 if(/\b(?:adapter routing|my adapters|my saved sites|my site list|my chat history|my project files|my saved drafts|my context limit|my model|my port|the privacy tab|the session tab|my learning history|a strategy trial|adaptive mode|defender stages?)\b/i.test(s)&&!/\b(?:python|pytorch|tensorflow|blender|excel)\b/i.test(s))return true;
 if(/\b(?:this app|my cartridge|cartridge passport|export a cartridge|stop (?:a|this|my) (?:run|task)|conversation only|director decisions|director checks|the director in unit|my strategy lab|my model (?:connect|not connect)|my site permissions|my task receipt|my sandbox|my local server|the worksheet tool|blocked cookies in this browser)\b/i.test(s))return true;
 if(/\b(?:in|with|using|for) (?:python|pytorch|rust|javascript|typescript|tensorflow|docker|chrome|firefox|excel|blender|java)\b/i.test(s))return false;
 if(/\b(?:use|open|enable|disable) director\b/i.test(s)||/\b(?:connect|switch|change) (?:to )?(?:a |the |my )?(?:local )?models?\b/i.test(s))return true;
 if(/\b(?:strategy lab|defender|habitat replay|verification frame|partridge|observatory|protector mode|honeytoken|decision log|working style|quick session|session settings|mount (?:a )?(?:read.only )?local folder|auto.memory|memory (?:&|and) skills|sites (?:&|and) approvals|stop all|fork fresh|mcp servers?|secret vault|github mcp|expand chat|thinking level|specialist ballot|mass add sites|full interactive|skill routing|my model offline|my model disconnected|no trials|models tab|aster guide|extended protection|export signed core|director checks|save offline view)\b/i.test(s))return true;
 return /\b(?:connect|switch|enable|disable|find|use|configure|import|export|set up|turn on|turn off|load|add|change|install|save|open|view|pause|clear)\b/i.test(s)&&
   /\b(?:local model|model port|my model|(?:a |the )?model in this browser|strata|lora adapters?|lora|cartridges?|trial results|my sites|site permissions|privacy settings|cookie isolation|tracker blocking|mcp|project files|my draft|sandbox|reasoning budget|context ceiling)\b/i.test(s);
}
// Reference the same settings across relevant articles. The public article
// corpus stays independent of these live UI details and user preferences.
const preferences=[
 {id:'progress-seconds',label:'Progress updates',path:'Settings or Updates above chat',topics:['research','start','export'],
  hint:'Choose Off, 15 or 30 seconds, or 1, 2 or 5 minutes. The live card shows changes during work. Expand the source count under a research answer to view collected links, screenshots and excerpts. Use Save report before closing Aster to keep a local copy.'},
 {id:'frame-switch',label:'Payment frames',path:'Merchant tab > above the chat box',topics:['privacy','sites','verification'],
  hint:'Ask Aster to open Wallet check for the current merchant tab. Name your wallet to find its visible button on an approved merchant page. If a checkout is private, the desktop can still check the visible boundaries of merchant controls and frames. View snapshot is for your eyes only. For an explicit fee request Aster checks the live base amount first. It can fill a verified empty amount field, recheck the quote and select one eligible native fee checkbox. If you name the same wallet again it keeps looking for your scan code. It checks the displayed total separately. On a public form, Aster can use a current image to locate the checkbox after verifying the entered amount. It rechecks the point against the same control before selecting it. Ask why a wallet action stopped for the reason behind the last check. Some sites update totals only after a manual change. Ask for a phone scan screen with Google Pay, Venmo or Apple Pay. Aster can bring an already displayed, labeled code into view. It can look for a scan pattern on supported provider surfaces without reading the code or authorizing payment. Start or end a task with a separate sentence like "I authorize you to click Venmo once." Or type "click it" for the current wallet. Open Session before starting. Optionally enter a USD cap per checkout or for the whole session, then check Preapprove wallet access. A blank cap or the first-use dialog permits uncapped access. A capped request needs a one-time amount including fees. The session budget counts approved checkouts, even if unpaid. A verified same-amount wallet switch reuses its reservation. Session approval covers wallet opening steps on approved sites and recognized payment frames, including Adyen and PayPal, until you quit Aster or revoke in Session. A merchant can charge a saved method immediately. Chat text cannot grant access. If no click was sent, say "use vision and click Google Pay" with your wallet name for a local button check and fresh review. Listing allowed wallets with a clear preference starts a review only. Aster checks the same tab after a click. Each distinct button is checked again. Under Ask each time, each step needs your review. After a permission reload, you can name a button on the same wallet, for example "use vision and click the Continue with Google Pay button". A plain button with the same action cannot substitute for the requested wallet. When repeated public reads stall, Unit can check the active tab visually with a local vision model. Type godmode while stuck to look now and check results for this task, or godmode: followed by a new goal. At checkout, name the exact wallet action for a fresh local check. Godmode alone cannot approve a click. Say text only to opt out. Private checkout and other desktop windows stay outside this automatic check. To change methods on an active one-time checkout, name the new wallet. If asked which one, reply with the wallet name in the same tab within 90 seconds. Say "check visually" to check the image inside a distinct checkout button locally. Only the button interior can go to the connected local vision model. The full checkout preview stays private. The session stays on across wallet changes. If a previous payment may be pending, check its status. After cancellation, tell Aster which wallet you cancelled and which one to switch to. A processor frame can support the selected wallet. Aster watches for late buttons and checks again after a permission reload. If the task ended, say continue. A separate visible merchant button can be reviewed by naming its exact label in a direct authorization. Ask what is happening for a read-only check. Continue looks for a distinct step without retrying or reloading. Cancel is the default. A button may initiate payment immediately, before any phone prompt. The Session control can revoke access at any time. Aster cannot guarantee a QR or retry a click. Check the recipient, amount, fees and recurrence first. Payment frames appears above the chat box only after Sites blocks a recognized, eligible provider frame in this tab. If a wallet control is visible, look under Optional frames. Highlight outlines it again. If a new window was blocked, Open in browser can open the eligible merchant address in your default browser. Verify the total there. Private checkout alone does not mean a frame was blocked. A requested wallet filters out unrelated providers. If several domains are listed, review each one you need and approve the selected domains together. Allow reloads the page and may clear unsaved fields. After a pending wallet check, the same tab can check again once after reload. An outlined frame alone cannot confirm a button or availability. Never infer wallet availability or a pending permission from this guide. Verify the items and final total yourself.'},
 {id:'lab-idle',label:'Learn and grow during idle time',path:'Strategy lab (Ctrl+Shift+L)',topics:['self-study','arena','lab','genesis'],
  hint:'Turn this switch on to practice automatically. Observe can train. Home > Training shows the next lesson, last result and Pause. Use Teach Aster to choose a skill or add an example. Home > Training > Advanced > Live shows the current map. This shares the same saved switch. A local model lesson needs two quiet minutes and an available local model. Preferences survive restart.'},
 {id:'lab-mode',label:'Strategy learning mode',path:'Strategy lab (Ctrl+Shift+L)',topics:['lab','self-study'],
  hint:'Adaptive is a separate prerequisite for learning. This menu controls strategy trials. It is separate from the idle switch.'}
];
return {sections,byId,search,helpQuestion,controlIndex,preferences,mazeLesson,version:'0.31.1'};
});
