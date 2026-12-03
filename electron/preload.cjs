const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('shiciUpdater', {
  getVersion: () => ipcRenderer.invoke('app-version'),
  check: () => ipcRenderer.invoke('check-update'),
  downloadAndInstall: (url, onProgress) => {
    let listener = null;
    if (onProgress) {
      listener = (_event, percent) => onProgress(percent);
      ipcRenderer.on('download-progress', listener);
    }
    const promise = ipcRenderer.invoke('download-update', url);
    if (listener) {
      promise.finally(() => ipcRenderer.removeListener('download-progress', listener));
    }
    return promise;
  },
  launch: (exe, oldDir) => ipcRenderer.invoke('launch-version', exe, oldDir),
});
