const {contextBridge,ipcRenderer}=require('electron');
const config=ipcRenderer.sendSync('desktop:bootstrap');
contextBridge.exposeInMainWorld('agencyDesktop',Object.freeze({
  config,
  saveSettings:input=>ipcRenderer.invoke('desktop:settings',input),
  chooseBackground:()=>ipcRenderer.invoke('desktop:background'),
}));
