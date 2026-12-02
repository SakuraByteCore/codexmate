'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktopBridge', {
    retry: function () { ipcRenderer.send('desktop-retry'); },
    downloadUpdate: function (url) { return ipcRenderer.invoke('desktop-download-update', url); }
});
