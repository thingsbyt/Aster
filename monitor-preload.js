const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('monitor',{onUpdate:fn=>ipcRenderer.on('monitor-update',(_e,data)=>fn(data)),onTheme:fn=>ipcRenderer.on('theme-changed',(_e,theme)=>fn(theme))});
