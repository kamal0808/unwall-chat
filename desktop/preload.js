const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('unwallShell', {
  isShell: true,
  open: (id, url, rect) => ipcRenderer.send('panel:open', id, url, rect),
  move: (id, rect) => ipcRenderer.send('panel:move', id, rect),
  close: (id) => ipcRenderer.send('panel:close', id),
  closeAll: () => ipcRenderer.send('panel:closeAll'),
});
