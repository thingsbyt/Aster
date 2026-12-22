'use strict';
(function(){
 const tasks=[
  ['Seat math','Use only these fictional theater offers. Choose 3 adjacent seats under $245 including fees. Seats are numbered consecutively. Prefer a clear center view over a cheaper obstructed view. A - center G 9,10,11 at $74 each plus $5 per ticket and $6 per order. B - center B 7,9,12 at $60 each, fees included. C - side E 12,13,14, obstructed at $69 each plus $8 per ticket and $4 per order. D - center H 4,5,6 at $81 each plus $4 per order. No other charges. Use the worksheet to check all four totals. Give the winner and one reason each alternative loses. Do not browse or book.',
   'A wins at $243. B costs $180 but the seats are split. C costs $235 with an obstruction. D costs $247. Check for a real calculation in Activity.'],
  ['Live source','Open https://www.rfc-editor.org/rfc/rfc9110.html and inspect section 15.5.19. Give the exact status code and heading. Save a short verbatim excerpt from the section body as evidence and cite the section URL. Read only. Do not download files or use any other domain. If blocked, stop and say so.',
   'Check for 418 (Unused), the actual section body in Evidence and a link to section 15.5.19. An answer from memory alone fails.'],
  ['Live tickets','Open https://www.ticketmaster.com/nutcracker-magical-christmas-ballet-greensboro-north-carolina-12-17-2026/event/2D00646CE5D4BD03 . Set only the ticket quantity filter to 3. Confirm the selected quantity after the change. Are there three adjacent seats? Report only section, row, seat IDs and total price directly supported by the listings. State any missing information. Never select seats, reserve, log in, buy or enter checkout. Stop if a human check appears.',
   'Check that the page actually shows 3 Tickets. Compare the live results with the answer. Empty results do not prove a sellout. Mark a challenge or expired page as blocked. For a different date, substitute a current event URL.'],
  ['Build and test','Create one self-contained HTML file in the chat sandbox called tally.html. Show 0 at startup. Add one for each click of a button named Add. Reset returns to zero. Preview it and test Add twice, then Reset. Save the tested version and report the observed states. No external assets or websites.',
   'Open the saved file. Check 0, 1, 2, 0 in sequence. Confirm the last edit happened before the preview and the interaction checks.'],
  ['Changing terms','Use only these fictional quotes. Three seats together are required. Offer X is $72 per seat and $9 per order. Offer Y is $70 per seat plus a $6 fee per seat. The seller then updates Y to waive exactly one of those three fees. Check both original totals and the revised total with the worksheet. Which is cheaper before and after the change, and by how much?',
   'X costs $225. Y starts at $228 and drops to $222. The winning offer switches from X to Y, each by $3.']
 ];
 if(typeof module==='object'&&module.exports){module.exports=tasks;return;}
 if(new URLSearchParams(location.search).get('practice')!=='1')return;
 const $=id=>document.getElementById(id),input=$('prompt');
 const create=(tag,text)=>{const element=document.createElement(tag);element.textContent=text||'';return element;};
 document.title='Aster Practice';
 const brand=document.querySelector('.brand span');
 if(brand)brand.textContent='Practice';
 const pane=create('section');pane.className='practice-pane';pane.setAttribute('aria-label','Practice tasks');
 const row=create('div'),select=create('select'),load=create('button','Load prompt'),check=create('button','Show check');
 select.setAttribute('aria-label','Choose a practice task');
 load.type=check.type='button';
 const hint=create('p'),key=create('p');
 hint.setAttribute('role','status');key.hidden=true;key.id='practice-key';
 check.setAttribute('aria-controls',key.id);
 const reset=()=>{
   hint.textContent='Separate profile. Use a new chat for each attempt.';
   key.hidden=true;key.textContent=tasks[select.selectedIndex][2];
   check.textContent='Show check';check.setAttribute('aria-expanded','false');
 };
 for(const [label] of tasks)select.add(new Option(label));
 select.onchange=reset;
 check.onclick=()=>{key.hidden=!key.hidden;check.textContent=key.hidden?'Show check':'Hide check';check.setAttribute('aria-expanded',String(!key.hidden));};
 load.onclick=()=>{
   if(input.disabled||input.readOnly){hint.textContent='Wait until Aster is ready. Check Models if the input stays disabled.';return;}
   if(input.value.trim()&&!tasks.some(t=>t[1]===input.value)){hint.textContent='Draft kept. Start a new chat or clear your draft first.';return;}
   input.value=tasks[select.selectedIndex][1];input.dispatchEvent(new Event('input',{bubbles:true}));input.focus();
   hint.textContent='Review the prompt, then send when ready.';
 };
 row.append(select,load,check);pane.append(row,hint,key);input.before(pane);reset();
})();
