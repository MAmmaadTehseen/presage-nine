// Runs before the page. Exposes the SDK's own bridge plus a few named calls,
// and nothing else from Node or Electron.
'use strict';

require('@smartspectra/node-sdk/preload');
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nine', {
  startup: () => ipcRenderer.invoke('nine:startup'),
  key: () => ipcRenderer.invoke('nine:key'),
  list: () => ipcRenderer.invoke('nine:list'),
  read: (id) => ipcRenderer.invoke('nine:read', id),
  save: (recording) => ipcRenderer.invoke('nine:save', recording),
  remove: (id) => ipcRenderer.invoke('nine:remove', id),
  removeAll: () => ipcRenderer.invoke('nine:remove-all'),
});
