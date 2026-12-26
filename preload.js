const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('murasaWidget', {
  onStatusUpdate: (cb) => ipcRenderer.on('status-update', (_e, data) => cb(data)),
  onSettingsUpdate: (cb) => ipcRenderer.on('settings-update', (_e, data) => cb(data)),
  getInitialState: () => ipcRenderer.invoke('get-initial-state'),
  dismissBubble: () => ipcRenderer.send('dismiss-bubble'),
  openContextMenu: () => ipcRenderer.send('open-context-menu'),
});
