const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('commonplace', {
  load: () => ipcRenderer.invoke('load'),
  add: lines => ipcRenderer.invoke('add', lines),
  remove: id => ipcRenderer.invoke('remove', id),
  edit: (what, ...args) => ipcRenderer.invoke('edit', what, ...args),
  next: wish => ipcRenderer.invoke('next', wish),
  ask: (question, before) => ipcRenderer.invoke('ask', question, before),
  read: () => ipcRenderer.invoke('read'),
  stop: () => ipcRenderer.invoke('stop'),
  connect: () => ipcRenderer.invoke('connect'),
  disconnect: () => ipcRenderer.invoke('disconnect'),
  sync: () => ipcRenderer.invoke('sync'),
  file: csv => ipcRenderer.invoke('file', csv),
  visit: id => ipcRenderer.invoke('visit', id),
  onProgress: fn => ipcRenderer.on('progress', (_e, k) => fn(k)),
  onUpdate: fn => ipcRenderer.on('update', (_e, state) => fn(state)),
});
