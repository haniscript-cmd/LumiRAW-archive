const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('lumiNative', Object.freeze({
  isElectron: true,
  platform: process.platform,
  getPathForFile: (file) => {
    try {
      if (!file) return '';
      if (webUtils && typeof webUtils.getPathForFile === 'function') {
        return webUtils.getPathForFile(file) || '';
      }
      return typeof file.path === 'string' ? file.path : '';
    } catch {
      return '';
    }
  },
  openFolderInExplorer: (targetPath) => ipcRenderer.invoke('fs:openFolderInExplorer', targetPath),
  revealInExplorer: (targetPath) => ipcRenderer.invoke('fs:revealInExplorer', targetPath),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  window: Object.freeze({
    minimize: () => ipcRenderer.invoke('window:minimize'),
    maximize: () => ipcRenderer.invoke('window:maximize'),
    isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
    setFullscreen: (flag) => ipcRenderer.invoke('window:setFullscreen', Boolean(flag)),
    isFullscreen: () => ipcRenderer.invoke('window:isFullscreen'),
    close: () => ipcRenderer.invoke('window:close'),
    confirmClose: () => ipcRenderer.invoke('window:confirmClose'),
    forceClose: () => ipcRenderer.invoke('window:force-close'),
    onMaximizedChanged: (callback) => {
      if (typeof callback !== 'function') return () => {};
      const listener = (_event, isMax) => callback(Boolean(isMax));
      ipcRenderer.on('window:maximizedChanged', listener);
      return () => ipcRenderer.removeListener('window:maximizedChanged', listener);
    },
    onFullscreenChanged: (callback) => {
      if (typeof callback !== 'function') return () => {};
      const listener = (_event, isFull) => callback(Boolean(isFull));
      ipcRenderer.on('window:fullscreenChanged', listener);
      return () => ipcRenderer.removeListener('window:fullscreenChanged', listener);
    },
    onCloseRequested: (callback) => {
      if (typeof callback !== 'function') return () => {};
      const listener = () => callback();
      ipcRenderer.on('window:closeRequested', listener);
      return () => ipcRenderer.removeListener('window:closeRequested', listener);
    },
  }),
  fs: Object.freeze({
    pickDirectory: (defaultPath) => ipcRenderer.invoke('fs:pickDirectory', defaultPath),
    pickFiles: (options) => ipcRenderer.invoke('fs:pickFiles', options),
    openFolderInExplorer: (targetPath) => ipcRenderer.invoke('fs:openFolderInExplorer', targetPath),
    revealInExplorer: (targetPath) => ipcRenderer.invoke('fs:revealInExplorer', targetPath),
    getDefaultProjectsDir: () => ipcRenderer.invoke('fs:getDefaultProjectsDir'),
    scanDirectory: (dirPath, recursive = true) => ipcRenderer.invoke('fs:scanDirectory', dirPath, Boolean(recursive)),
    stat: (targetPath) => ipcRenderer.invoke('fs:stat', targetPath),
    listDir: (dirPath) => ipcRenderer.invoke('fs:listDir', dirPath),
    readFile: (filePath) => ipcRenderer.invoke('fs:readFile', filePath),
    readFileHead: (filePath, maxBytes) => ipcRenderer.invoke('fs:readFileHead', filePath, maxBytes),
    writeFile: (filePath, data) => ipcRenderer.invoke('fs:writeFile', filePath, data),
    copyFile: (srcPath, destPath) => ipcRenderer.invoke('fs:copyFile', srcPath, destPath),
    moveFile: (srcPath, destPath) => ipcRenderer.invoke('fs:moveFile', srcPath, destPath),
    deleteFile: (filePath) => ipcRenderer.invoke('fs:deleteFile', filePath),
    renameDirectory: (oldPath, newName) => ipcRenderer.invoke('fs:renameDirectory', oldPath, newName),
    moveDirectory: (srcDirPath, targetParentDirPath) =>
      ipcRenderer.invoke('fs:moveDirectory', srcDirPath, targetParentDirPath),
    checkRemovableDrives: (paths) => ipcRenderer.invoke('fs:checkRemovableDrives', paths),
    saveProjectDialog: (defaultName, defaultDir) =>
      ipcRenderer.invoke('dialog:saveProject', defaultName, defaultDir),
    openProjectDialog: (defaultDir) =>
      ipcRenderer.invoke('dialog:openProject', defaultDir),
  }),
  cli: Object.freeze({
    consumeInitialPaths: () => ipcRenderer.invoke('cli:consumeInitialPaths'),
    onOpenPath: (callback) => {
      if (typeof callback !== 'function') return () => {};
      const listener = (_event, folderPath) => callback(String(folderPath || ''));
      ipcRenderer.on('cli:openPath', listener);
      return () => ipcRenderer.removeListener('cli:openPath', listener);
    },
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
  raw: Object.freeze({
    extractThumb: (filePath) => ipcRenderer.invoke('raw:extractThumb', filePath),
    getFullResPreview: (filePath) => ipcRenderer.invoke('raw:getFullResPreview', filePath),
    readRawForDecode: (filePath) => ipcRenderer.invoke('raw:readRawForDecode', filePath),
  }),
  dev: Object.freeze({
    openDevTools: () => ipcRenderer.invoke('dev:openDevTools'),
    openUserDataFolder: () => ipcRenderer.invoke('dev:openUserDataFolder'),
    reloadWindow: () => ipcRenderer.invoke('dev:reloadWindow'),
  }),
  cache: Object.freeze({
    getSizeBytes: () => ipcRenderer.invoke('cache:getSizeBytes'),
    clear: () => ipcRenderer.invoke('cache:clear'),
  }),
  updater: Object.freeze({
    getVersion: () => ipcRenderer.invoke('updater:getVersion'),
    checkForUpdates: () => ipcRenderer.invoke('updater:check'),
    downloadUpdate: () => ipcRenderer.invoke('updater:download'),
    installUpdateNow: () => ipcRenderer.invoke('updater:installNow'),
    setAutoInstallOnQuit: (enabled) => ipcRenderer.invoke('updater:setAutoInstallOnQuit', Boolean(enabled)),
    onStatus: (callback) => {
      if (typeof callback !== 'function') return () => {};
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('updater:status', listener);
      return () => ipcRenderer.removeListener('updater:status', listener);
    },
  }),
  logs: Object.freeze({
    append: (entry) => ipcRenderer.send('logs:append', entry),
    getAll: () => ipcRenderer.invoke('logs:getAll'),
    clear: () => ipcRenderer.invoke('logs:clear'),
    flushNow: () => ipcRenderer.invoke('logs:flushNow'),
    openFolder: () => ipcRenderer.invoke('logs:openFolder'),
    exportToFile: (content) => ipcRenderer.invoke('logs:export', content),
    onEntry: (callback) => {
      if (typeof callback !== 'function') return () => {};
      const listener = (_event, entry) => callback(entry);
      ipcRenderer.on('logs:entry', listener);
      return () => ipcRenderer.removeListener('logs:entry', listener);
    },
  }),
}));
