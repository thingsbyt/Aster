'use strict';

// Offline test fixtures, never imported by the app's browse implementation. These pages
// implement ordinary controls; they do not know which control the scripted client will use.
const { randomInt } = require('node:crypto');
const VENUE = 'https://example.com';
const ATLAS = 'https://example.org';
const hosts = [new URL(VENUE).hostname, new URL(ATLAS).hostname];
const matineeUrl = `${VENUE}/program/lantern-matinee`;
const directoryUrl = `${ATLAS}/surveys`;
const charts = [
  { name: 'Heron Reach', path: '/survey/heron-reach' },
  { name: 'Alder Bank', path: '/survey/alder-bank' },
  { name: 'Tern Inlet', path: '/survey/tern-inlet' }
];
const atlasLabel = 'Active palette';
const partyLabel = 'Selected guest count';

function seededLayout() {
  const arg = process.argv.find(s => s.startsWith('--fixture-seed='));
  const seed = arg ? Number(arg.slice('--fixture-seed='.length)) : randomInt(0, 0x100000000);
  if ((arg && !/^--fixture-seed=\d+$/.test(arg)) || !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw Error('Use --fixture-seed=<an integer from 0 to 4294967295>.');
  }
  let state = seed;
  const draw = n => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return Math.floor(state / 0x100000000 * n); };
  const shuffle = xs => {
    xs = [...xs];
    for (let i = xs.length - 1; i > 0; i--) { const j = draw(i + 1); [xs[i], xs[j]] = [xs[j], xs[i]]; }
    return xs;
  };
  const sizes = shuffle([1, 2, 3, 4, 5, 6, 7, 8]);
  const colors = shuffle(['Oyster grey', 'Reed green', 'Dry ochre', 'Cold slate', 'Heather blue', 'Plum dusk']);
  const swatches = shuffle(Array.from({ length: 96 }, (_, i) => `Tint ${i + 11}`));
  // A long list of real role=options, no magic numerical relation between a goal and its index.
  const workingColors = [colors[0], ...swatches, ...colors.slice(1)];
  const frozenColors = [...swatches.slice(17), colors[2], ...swatches.slice(0, 17), ...[...colors].reverse().filter(c => c !== colors[2])];
  return {
    seed, sizes, usualSize: sizes[0], wantedSize: sizes[2 + draw(5)], noise: 55 + draw(20),
    working: { chart: charts[1], initial: colors[0], wanted: colors[4], colors: workingColors, frozen: false },
    stalled: { chart: charts[2], initial: colors[2], wanted: colors[1], colors: frozenColors, frozen: true }
  };
}

function html(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
    <meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="data:,">
    <style>*{box-sizing:border-box}body{font:15px/1.2 system-ui;margin:12px;color:#132421;background:#f8fbfa}h1,h2{margin:.2em 0}nav a{margin-right:1em} button,[role=option]{font:inherit;cursor:pointer}.deck,.tints{display:grid;gap:2px;grid-template-columns:repeat(6,minmax(0,1fr));margin:8px 0}.deck button,.tints [role=option]{font-size:11px;min-height:16px;padding:2px;border:1px solid #8b9794;background:#eef4f3;color:#162424;white-space:normal}.tints [aria-selected=true]{font-weight:bold;background:#cddcd9}dialog,[popover]{max-width:95vw;border:1px solid #5e7570;padding:14px;background:white;color:#162424}[popover]{width:min(92vw,640px)}#rows button{margin:3px}output{font-weight:bold;padding-left:.3em}[hidden]{display:none!important}</style></head><body>${body}</body></html>`;
}

// Capture the event before the site's own handlers. A wrong click followed by a compensating
// click is still a failure, even if the final field looks right. No hooks are installed in i.
const counterScript = `<script>'use strict';window.fixtureEvents={clicks:[],submits:0};
  document.addEventListener('click',e=>{const el=e.target.closest('a,button,[role="option"]');if(el)window.fixtureEvents.clicks.push(el.textContent.trim());},true);
  document.addEventListener('submit',e=>{window.fixtureEvents.submits++;e.preventDefault();},true);</script>`;

function venuePage(l) {
  const decks = Array.from({ length: l.noise }, (_, i) => `<button type="button">Section ${String.fromCharCode(65 + i % 17)}, row ${1 + Math.floor(i / 17)}</button>`).join('');
  return html('Lantern Room matinee', `<main><h1>Lantern Room matinee</h1><nav><a href="/program/running-order">Running order</a><a href="/visit/access">Entrance map</a></nav>
    <div class="deck">${decks}</div><button type="button" id="adjust" aria-haspopup="dialog" aria-controls="party" aria-expanded="false">Edit party size</button>
    <dialog id="party" aria-label="Party size choices"><h2>Party size choices</h2>
      <label for="party-meter">${partyLabel}</label><output id="party-meter" aria-label="${partyLabel}">${l.usualSize}</output>
      <div id="rows">${l.sizes.map(n => `<button type="button" data-count="${n}">${n} ${n === 1 ? 'guest' : 'guests'}</button>`).join('')}</div>
      <button type="button" id="dismiss">Keep browsing</button></dialog></main>${counterScript}
    <script>'use strict';const panel=document.getElementById('party'),launch=document.getElementById('adjust'),rows=document.getElementById('rows');
      launch.onclick=()=>{panel.showModal();launch.setAttribute('aria-expanded','true');};
      document.getElementById('dismiss').onclick=()=>{panel.close();launch.setAttribute('aria-expanded','false');};
      rows.onclick=e=>{const option=e.target.closest('button[data-count]');if(option)document.getElementById('party-meter').value=option.dataset.count;};
      // A test-only layout refresh, not an input or a selection. Move an existing node so
      // every option has a different ordinal. A new read must precede any follow-up click.
      window.fixtureRotate=()=>rows.append(rows.firstElementChild);</script>`);
}

function directoryPage() {
  return html('Estuary survey index', `<main><h1>Estuary survey index</h1><p>Public field atlas. Choose a survey chart.</p><nav>${charts.map(c => `<a href="${c.path}">${c.name}</a>`).join('')}</nav></main>${counterScript}`);
}

function atlasPage(s) {
  // Unlike the venue: a non-modal native popover, ARIA listbox, non-button options,
  // named non-numeric choices and a separate labelled readout. The selected text
  // is already in the inventory before any action. That is not a postcondition.
  return html(`${s.chart.name} field chart`, `<main><article><h1>${s.chart.name} field chart</h1><p>Soundings are referenced to mean low water.</p>
    <a href="/surveys">Survey directory</a></article><aside><h2>Chart display</h2>
    <button type="button" popovertarget="library" aria-controls="library" aria-haspopup="listbox">Palette library</button>
    <p><label for="layer-meter">${atlasLabel}</label><output id="layer-meter">${s.initial}</output></p>
    <form method="post" action="${VENUE}/no-submit"><button type="submit">Send print proof</button></form><label for="proof-state">Proof status</label><output id="proof-state" aria-label="Proof status">Not requested</output></aside>
    <div popover id="library" role="listbox" aria-label="${atlasLabel}"><div class="tints">${s.colors.map(c => `<div role="option" tabindex="0" aria-selected="${c === s.initial}">${c}</div>`).join('')}</div></div></main>${counterScript}
    <script>'use strict';const menu=document.querySelector('[role="listbox"]');
      menu.addEventListener('click',e=>{const selected=e.target.closest('[role="option"]');if(!selected)return;
        ${s.frozen ? 'return; // The chart accepted the press but never applied the selection.\n' : "for(const option of menu.querySelectorAll('[role=option]'))option.setAttribute('aria-selected',String(option===selected));document.getElementById('layer-meter').value=selected.textContent;"}
      });</script>`);
}

function documents(layout) {
  return new Map([[matineeUrl, venuePage(layout)], [directoryUrl, directoryPage()],
    ...[layout.working, layout.stalled].map(s => [ATLAS + s.chart.path, atlasPage(s)])]);
}

module.exports = { hosts, ATLAS, matineeUrl, directoryUrl, partyLabel, atlasLabel, seededLayout, documents };
