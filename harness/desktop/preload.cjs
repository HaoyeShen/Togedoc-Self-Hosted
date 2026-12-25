const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('harnessDesktop', {
  textClipboard: op => ipcRenderer.invoke('text:clipboard', op),
  onContextChoice: handler => {
    ipcRenderer.on('context:choose', (_event, ticket, name) => handler(ticket, name));
  },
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
