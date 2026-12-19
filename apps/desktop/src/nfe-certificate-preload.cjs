'use strict'

const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('nfeCertificateSetup', {
  submit: password => ipcRenderer.send('nfe-certificate:submit', password),
  cancel: () => ipcRenderer.send('nfe-certificate:cancel'),
  onResult: callback => {
    const listener = (_event, result) => callback(result)
    ipcRenderer.on('nfe-certificate:result', listener)
    return () => ipcRenderer.removeListener('nfe-certificate:result', listener)
  },
})
