'use strict';

// Captures a compact, privacy-filtered DOM progress fingerprint including visible controls,
// ARIA toggle states (expanded/selected/checked/pressed), and checked non-sensitive radio/checkbox
// inputs (including CSS-hidden radios styled behind native <label> elements).
const BROWSER_PROGRESS_DOM_SCRIPT = `(()=>{const visible=a=>{const r=a.getBoundingClientRect(),s=getComputedStyle(a);return r.width>0&&r.height>0&&s.display!=='none'&&s.visibility!=='hidden'};const sensitive=a=>/(passw|secret|credit|card|cvv|ssn|otp|email|phone|address)/i.test([a.type,a.name,a.id,a.autocomplete,a.getAttribute&&a.getAttribute('aria-label')].join(' '));const text=a=>(a.innerText||a.getAttribute('aria-label')||a.title||'').trim().replace(/\\s+/g,' ').slice(0,80);const buttons=[...document.querySelectorAll('button,[role="button"],[role="radio"],[role="checkbox"],[role="tab"],[role="switch"],[role="dialog"],h1,h2')].filter(visible).slice(0,60).map(a=>[text(a),a.getAttribute('aria-expanded'),a.getAttribute('aria-selected'),a.getAttribute('aria-checked'),a.getAttribute('aria-pressed')]);const fields=[...document.querySelectorAll('input,select,textarea')].filter(visible).filter(a=>!sensitive(a)).slice(0,30).map(a=>[a.type,a.name,String(a.value||'').slice(0,100),a.getAttribute('aria-expanded'),a.type==='radio'||a.type==='checkbox'?Boolean(a.checked):null]);const checked=[...document.querySelectorAll('input[type="radio"]:checked,input[type="checkbox"]:checked')].filter(a=>!sensitive(a)).slice(0,30).map(a=>[a.type,a.name,String(a.value||'').slice(0,60),a.id||'']);// Layers can mount beyond the first 60 controls. Exclude form values.
const layers=[...document.querySelectorAll('dialog[open],[role="dialog"],[role="alertdialog"],[aria-modal="true"],[role="listbox"],[role="menu"],[popover]')].filter(visible).slice(-4).map(el=>[el.getAttribute('aria-label'),Math.floor((el.scrollTop||0)/200),[...(el.querySelectorAll?.('h1,h2,h3,h4,h5,button,a[href],[role="button"],[role="option"]')||[])].filter(visible).slice(0,20).map(c=>[text(c),c.getAttribute('aria-selected')])]);
return JSON.stringify([location.pathname,document.title,buttons,fields,checked,Math.floor(scrollY/300),layers])})()`;

class BrowserProgress {
 constructor(){this.reset();}
 reset(){this.url='';this.entries=[];this.strikes=0;}
 observe({url,state,name,ok=true}){
  if(!url||!state)return null;
  if(url!==this.url){this.reset();this.url=url;}
  if(!['view_page','read_page','visual_pointer','click_control','fill_field','select_option'].includes(name))return null;
  this.entries.push({state,name,ok});if(this.entries.length>12)this.entries.shift();
  if(this.entries.length<12)return null;
  const actions=this.entries.filter(e=>['visual_pointer','click_control','fill_field','select_option'].includes(e.name)).length;
  const unique=new Set(this.entries.map(e=>e.state)).size;
  if(actions<4||unique>3)return null;
  // First sight of a new panel late in the window deserves a chance to be read.
  // A/B oscillation is still detected, as is a third panel that stays stuck.
  if(this.entries.findIndex(e=>e.state===state)>=9)return null;
  this.entries=[];this.strikes++;return this.strikes===1?'recover':'stop';
 }
}
module.exports={BrowserProgress,BROWSER_PROGRESS_DOM_SCRIPT};
