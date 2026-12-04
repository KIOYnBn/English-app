const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('shiciUpdater', {
  getVersion: () => ipcRenderer.invoke('app-version'),
  check: () => ipcRenderer.invoke('check-update'),
  downloadAndInstall: (url, onProgress) => {
    let listener = null;
    if (onProgress) {
      listener = (_event, progress) => onProgress(progress);
      ipcRenderer.on('download-progress', listener);
    }
    const promise = ipcRenderer.invoke('download-update', url);
    if (listener) {
      const clean = () => { try { ipcRenderer.removeListener('download-progress', listener); } catch { /* 忽略 */ } };
      void promise.then(clean, clean);
    }
    return promise;
  },
  launch: (exe, oldDir, result) => ipcRenderer.invoke('launch-version', exe, oldDir, result),
});
