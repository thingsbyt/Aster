const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('review',{
  onData:fn=>ipcRenderer.on('review-data',(_e,data)=>fn(data)),
  onTimer:fn=>ipcRenderer.on('review-timer-state',(_e,state)=>fn(state)),
  decide:value=>ipcRenderer.send('review-decision',value),
  timerAction:action=>ipcRenderer.send('review-timer',action)
});
