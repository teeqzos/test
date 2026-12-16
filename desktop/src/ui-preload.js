'use strict';
// Preload для служебных окон приложения (выбор экрана, настройка адреса). На сайт не подключается.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('meetspaceUi', {
  getSources: () => ipcRenderer.invoke('picker:sources'),
  choose: (id, audio) => ipcRenderer.send('picker:choose', { id, audio: !!audio }),
  cancel: () => ipcRenderer.send('picker:cancel'),
  getServer: () => ipcRenderer.invoke('setup:get'),
  saveServer: (url) => ipcRenderer.invoke('setup:save', url),
  closeSetup: () => ipcRenderer.send('setup:close'),
});
