const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lumiNative', Object.freeze({
  isElectron: true,
  platform: process.platform,
  window: Object.freeze({
    minimize: () => ipcRenderer.invoke('window:minimize'),
    maximize: () => ipcRenderer.invoke('window:maximize'),
    isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
    close: () => ipcRenderer.invoke('window:close'),
    onMaximizedChanged: (callback) => {
      if (typeof callback !== 'function') return () => {};
      const listener = (_event, isMax) => callback(Boolean(isMax));
      ipcRenderer.on('window:maximizedChanged', listener);
      return () => ipcRenderer.removeListener('window:maximizedChanged', listener);
    },
  }),
  fs: Object.freeze({
    pickDirectory: (defaultPath) => ipcRenderer.invoke('fs:pickDirectory', defaultPath),
    pickFiles: (options) => ipcRenderer.invoke('fs:pickFiles', options),
    openFolderInExplorer: (targetPath) => ipcRenderer.invoke('fs:openFolderInExplorer', targetPath),
    stat: (targetPath) => ipcRenderer.invoke('fs:stat', targetPath),
    listDir: (dirPath) => ipcRenderer.invoke('fs:listDir', dirPath),
    readFile: (filePath) => ipcRenderer.invoke('fs:readFile', filePath),
    writeFile: (filePath, data) => ipcRenderer.invoke('fs:writeFile', filePath, data),
    copyFile: (srcPath, destPath) => ipcRenderer.invoke('fs:copyFile', srcPath, destPath),
    moveFile: (srcPath, destPath) => ipcRenderer.invoke('fs:moveFile', srcPath, destPath),
    deleteFile: (filePath) => ipcRenderer.invoke('fs:deleteFile', filePath),
  }),
  drag: Object.freeze({
    startNativeDrag: (filePaths) => ipcRenderer.send('drag:startNativeDrag', filePaths),
  }),
  clipboard: Object.freeze({
    copyFiles: (filePaths) => ipcRenderer.invoke('clipboard:copyFiles', filePaths),
  }),
  editors: Object.freeze({
    scan: () => ipcRenderer.invoke('editors:scan'),
    browse: (editorKind) => ipcRenderer.invoke('editors:browse', editorKind),
    launch: (payload) => ipcRenderer.invoke('editors:launch', payload),
  }),
}));
