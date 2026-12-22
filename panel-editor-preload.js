const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('panelEditor',{onImage:fn=>ipcRenderer.on('panel-image',(_e,data)=>fn(data)),exportPanels:rects=>ipcRenderer.invoke('panel-export',rects),finish:()=>ipcRenderer.send('panel-finish')});
