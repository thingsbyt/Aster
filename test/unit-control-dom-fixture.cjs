'use strict';
// Finite DOM double for private-world scripts under node:test; not a browser/layout
// substitute. The separate Chromium acceptance fixtures exercise the real DOM.
const vm=require('node:vm');
const base='https://fixture.example/work';
function fixture(){
  const loc={href:base},doc={nodeType:9,children:[],activeElement:null,elementFromPoint(x,y){return this.hit||this.all().find(n=>n.top===y-5);}};
  function matches(e,selector){return selector.split(',').some(s=>{
    s=s.trim();let ok=true;s=s.replace(/:not\(([^()]*)\)/g,(_,t)=>{if(matches(e,t))ok=false;return '';});
    s=s.replace(/\[([\w-]+)(?:="?([^"\] ]+)"?( i)?)?\]/g,(_,name,value,ic)=>{const a=e.getAttribute(name);if(a==null||value!=null&&(ic?a.toLowerCase()!==value.toLowerCase():a!==value))ok=false;return '';});
    s=s.replace(/:([\w-]+)/g,(_,p)=>{ok=ok&&!!({disabled:e.disabled,modal:e.modal,'popover-open':e.popoverOpen}[p]);return '';});
    return ok&&(!s||s==='*'||s.toUpperCase()===e.tagName);
  });}
  let next=0;class Element {
    constructor(tag,attrs={},text=''){this.nodeType=1;this.tagName=tag.toUpperCase();this.attrs={...attrs};this.childNodes=[];this.parentElement=null;this.top=(++next)*10;this.clicks=0;this.style={};this.hidden=false;this.inert=false;this.disabled=false;this.modal=false;this.popoverOpen=false;if(text)this.setText(text);}
    setText(s){this.childNodes=[{nodeType:3,nodeValue:String(s),parentElement:this}];return this;}
    get textContent(){return this.childNodes.map(x=>x.nodeType===3?x.nodeValue:x.textContent).join('');}
    get innerText(){return this.textContent;}
    get labels(){return this.id?doc.all().filter(e=>e.tagName==='LABEL'&&e.attrs.for===this.id):[];}
    get type(){return this.attrs.type||({BUTTON:'submit',INPUT:'text'}[this.tagName])||'';}
    get id(){return this.attrs.id||'';} get name(){return this.attrs.name||'';}
    get href(){return this.attrs.href&&new URL(this.attrs.href,loc.href).href;}
    get value(){return this._value??(this.tagName==='OUTPUT'?this.textContent:this.attrs.value||'');}set value(s){this._value=String(s);if(this.tagName==='OUTPUT')this.setText(s);}
    get form(){return this.attrs.form?doc.getElementById(this.attrs.form):this.closest('form');}
    get action(){return new URL(this.attrs.action||loc.href,loc.href).href;}get method(){return this.attrs.method||'get';}get target(){return this.attrs.target||'';}
    get elements(){return this.tagName==='FORM'?doc.all().filter(e=>e!==this&&matches(e,'input,button,textarea,select')&&e.form===this):undefined;}
    get options(){return this.tagName==='SELECT'?this.querySelectorAll('option'):undefined;}
    get selected(){return this.tagName==='OPTION'?Boolean(this._selected||this.hasAttribute('selected')):undefined;}set selected(v){this._selected=Boolean(v);}
    get popoverTargetElement(){return doc.getElementById(this.attrs.popovertarget);}
    getRootNode(){let p=this;while(p.parentElement)p=p.parentElement;return p._shadowRoot||doc;}
    get isConnected(){let p=this,hops=0;while(p&&hops++<32){if(p===doc.documentElement)return true;p=p.parentElement||(p._shadowRoot?p._shadowRoot.host:null);}return false;}
    attachShadow({mode='open'}={}){const host=this;const root={mode,host,childNodes:[],get children(){return this.childNodes.filter(n=>n.nodeType===1);},append(...els){for(const e of els){e.parentElement=null;e._shadowRoot=root;this.childNodes.push(e);}return this;},querySelectorAll(s){return this.children.flatMap(e=>[...(e.matches(s)?[e]:[]),...e.querySelectorAll(s)]);},querySelector(s){return this.querySelectorAll(s)[0]||null;},contains(e){for(let p=e;p;p=p.parentElement)if(p._shadowRoot===root)return true;return false;}};this.shadowRoot=mode==='open'?root:null;return root;}
    getAttribute(k){return Object.hasOwn(this.attrs,k)?String(this.attrs[k]):null;}hasAttribute(k){return Object.hasOwn(this.attrs,k);}
    get children(){return this.childNodes.filter(n=>n.nodeType===1);}
    append(...els){for(const e of els){if(e.parentElement)e.parentElement.childNodes=e.parentElement.childNodes.filter(x=>x!==e);this.childNodes.push(e);e.parentElement=this;}return this;}
    remove(){if(this.parentElement){this.parentElement.childNodes=this.parentElement.childNodes.filter(x=>x!==this);this.parentElement=null;}}
    matches(s){return matches(this,s);}contains(e){for(let p=e;p;p=p.parentElement)if(p===this)return true;return false;}
    closest(s){for(let p=this;p;p=p.parentElement)if(matches(p,s))return p;return null;}
    querySelectorAll(s){return this.children.flatMap(e=>[...(e.matches(s)?[e]:[]),...e.querySelectorAll(s)]);}
    querySelector(s){return this.querySelectorAll(s)[0]||null;}
    getBoundingClientRect(){if(!this.isConnected||this.hidden)return {left:0,top:0,width:0,height:0,bottom:0,right:0};return {left:0,top:this.top,width:100,height:10,right:100,bottom:this.top+10};}
    scrollIntoView(){this.onScroll?.();}click(){this.clicks++;this.onClick?.();}
  }
  const el=(t,a,n)=>new Element(t,a,n);doc.documentElement=el('html');doc.body=el('body');doc.documentElement.append(doc.body);doc.baseURI=loc.href;doc.title='Private-world test';
  doc.all=()=>[doc.documentElement,...doc.documentElement.querySelectorAll('*')];doc.getElementById=id=>id&&doc.all().find(n=>n.id===id)||null;doc.querySelectorAll=s=>doc.all().filter(n=>n.matches(s));
  const global=vm.createContext({document:doc,location:loc,HTMLElement:Element,URL,innerWidth:2000,innerHeight:50000,getComputedStyle:e=>({display:'block',visibility:'visible',opacity:'1',contentVisibility:'visible',pointerEvents:'auto',overflowX:'visible',overflowY:'visible',...e.style})});
  const calls=[];const wc={getURL:()=>loc.href,isDestroyed:()=>false,isLoadingMainFrame:()=>false,async executeJavaScriptInIsolatedWorld(w,src,userGesture){calls.push({w,userGesture});return structuredClone(vm.runInContext(src[0].code,global));}};
  return {el,doc,loc,wc,calls};
}
module.exports={fixture,base};
