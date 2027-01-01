const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('harnessDesktop', {
  onCloseBlocked: handler => {
    const listener = () => handler();
    ipcRenderer.on('document:close-blocked', listener);
    return () => ipcRenderer.removeListener('document:close-blocked', listener);
  },
  answerClose: confirmed => ipcRenderer.send('document:close-answer', confirmed === true),
  textClipboard: op => ipcRenderer.invoke('text:clipboard', op),
  readModelKey: origin => ipcRenderer.invoke('model-key:read', origin),
  saveModelKey: (origin, key) => ipcRenderer.invoke('model-key:save', origin, key),
  chooseFolder: () => ipcRenderer.invoke('project:choose-folder'),
  saveFile: (name, bytes, folder) => ipcRenderer.invoke('office:save-file', name, bytes, folder),
  displays: () => ipcRenderer.invoke('aux:displays'),
  openAuxiliary: options => ipcRenderer.invoke('aux:open', options),
  updateAuxiliary: (id, data) => ipcRenderer.send('aux:update', id, data),
  closeAuxiliary: id => ipcRenderer.send('aux:close', id),
  arrangeAuxiliary: mode => ipcRenderer.send('aux:arrange', mode),
  auxiliaryState: () => ipcRenderer.invoke('aux:state'),
  auxiliaryAction: event => ipcRenderer.send('aux:action', event),
  onAuxiliaryMessage: handler => {
    const listener = (_event, value) => handler(value);
    ipcRenderer.on('aux:message', listener);
    return () => ipcRenderer.removeListener('aux:message', listener);
  },
});
