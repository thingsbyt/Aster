const {ipcRenderer}=require('electron');
document.addEventListener('click',event=>{
 if(!event.isTrusted||event.button!==0||event.defaultPrevented)return;
 const link=event.composedPath().find(node=>node instanceof HTMLAnchorElement&&node.href);
 if(!link)return;
 try{const url=new URL(link.href);if(!['http:','https:'].includes(url.protocol))return;event.preventDefault();ipcRenderer.send('preview-external-link',url.href);}catch{}
},true);
