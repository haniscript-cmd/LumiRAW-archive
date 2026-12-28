const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  shell,
  clipboard,
  nativeImage,
} = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');

/** @type {BrowserWindow | null} */
let mainWindow = null;

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0 && !value.includes('\0');
}

function assertSafeAbsolutePath(rawPath, label) {
  if (!isNonEmptyString(rawPath)) {
    throw new Error(`Invalid ${label}: empty path`);
  }
  const resolved = path.resolve(rawPath.trim());
  const parsed = path.parse(resolved);
  if (!parsed.root || resolved === parsed.root) {
    throw new Error(`Refusing unsafe operation on root path: ${resolved}`);
  }
  return resolved;
}

function getAppIconPath() {
  const candidates = [
    path.join(__dirname, '..', 'dist', 'LumiRaw.ico'),
    path.join(__dirname, '..', 'public', 'LumiRaw.ico'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

function getDragIconPath() {
  const ico = getAppIconPath();
  if (ico) {
    const img = nativeImage.createFromPath(ico);
    if (!img.isEmpty()) return img.resize({ width: 32, height: 32 });
  }
  return nativeImage.createEmpty();
}

function createMainWindow() {
  const iconPath = getAppIconPath();
  mainWindow = new BrowserWindow({
    width: 1520,
    height: 920,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#0F1012',
    frame: false,
    titleBarStyle: 'hidden',
    title: 'LumiRaw',
    icon: iconPath,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('window:maximizedChanged', true);
  });
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('window:maximizedChanged', false);
  });

  // Security: prevent unexpected external navigation inside the app window
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (typeof url === 'string' && (url.startsWith('https://') || url.startsWith('http://'))) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const devUrl = process.env.ELECTRON_DEV_URL;
    if (devUrl && targetUrl.startsWith(devUrl)) return;
    if (targetUrl.startsWith('file://')) return;
    event.preventDefault();
  });

  if (process.env.ELECTRON_DEV_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_DEV_URL);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

// ---------------------------------------------------------------------------
// Window Controls
// ---------------------------------------------------------------------------
ipcMain.handle('window:minimize', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  mainWindow.minimize();
  return true;
});

ipcMain.handle('window:maximize', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
    return false;
  }
  mainWindow.maximize();
  return true;
});

ipcMain.handle('window:isMaximized', () => {
  return Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isMaximized());
});

ipcMain.handle('window:close', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  mainWindow.close();
  return true;
});

// ---------------------------------------------------------------------------
// Native Dialogs & Explorer Integration
// ---------------------------------------------------------------------------
ipcMain.handle('fs:pickDirectory', async (_event, defaultPath) => {
  const opts = { properties: ['openDirectory', 'createDirectory'] };
  if (isNonEmptyString(defaultPath) && fs.existsSync(defaultPath)) {
    opts.defaultPath = path.resolve(defaultPath);
  }
  const result = mainWindow
    ? await dialog.showOpenDialog(mainWindow, opts)
    : await dialog.showOpenDialog(opts);
  if (result.canceled || !result.filePaths.length) return null;
  return result.filePaths[0];
});

ipcMain.handle('fs:pickFiles', async (_event, options) => {
  const opts = {
    properties: ['openFile', 'multiSelections'],
  };
  if (options && Array.isArray(options.filters)) {
    opts.filters = options.filters
      .filter((f) => f && isNonEmptyString(f.name) && Array.isArray(f.extensions))
      .slice(0, 10)
      .map((f) => ({
        name: f.name.trim(),
        extensions: f.extensions
          .filter((ext) => typeof ext === 'string' && /^[a-zA-Z0-9]+$/.test(ext))
          .slice(0, 32),
      }));
  }
  const result = mainWindow
    ? await dialog.showOpenDialog(mainWindow, opts)
    : await dialog.showOpenDialog(opts);
  if (result.canceled) return [];
  return result.filePaths;
});

ipcMain.handle('fs:openFolderInExplorer', async (_event, targetPath) => {
  if (!isNonEmptyString(targetPath)) return false;
  const resolved = path.resolve(targetPath.trim());
  if (!fs.existsSync(resolved)) return false;
  try {
    const stat = fs.statSync(resolved);
    if (stat.isFile()) {
      shell.showItemInFolder(resolved);
      return true;
    }
    const errMsg = await shell.openPath(resolved);
    return errMsg === '';
  } catch {
    return false;
  }
});

// ---------------------------------------------------------------------------
// Direct Filesystem Operations (with strict path validation)
// ---------------------------------------------------------------------------
ipcMain.handle('fs:stat', async (_event, rawPath) => {
  const resolved = assertSafeAbsolutePath(rawPath, 'stat path');
  const st = await fs.promises.stat(resolved);
  return {
    exists: true,
    isFile: st.isFile(),
    isDirectory: st.isDirectory(),
    size: st.size,
    mtimeMs: st.mtimeMs,
  };
});

ipcMain.handle('fs:listDir', async (_event, rawPath) => {
  const resolved = assertSafeAbsolutePath(rawPath, 'directory path');
  const entries = await fs.promises.readdir(resolved, { withFileTypes: true });
  return entries.map((e) => ({
    name: e.name,
    isDirectory: e.isDirectory(),
    isFile: e.isFile(),
  }));
});

ipcMain.handle('fs:readFile', async (_event, rawPath) => {
  const resolved = assertSafeAbsolutePath(rawPath, 'read path');
  const buf = await fs.promises.readFile(resolved);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
});

ipcMain.handle('fs:writeFile', async (_event, rawPath, data) => {
  const resolved = assertSafeAbsolutePath(rawPath, 'write path');
  await fs.promises.mkdir(path.dirname(resolved), { recursive: true });
  const bytes =
    data instanceof Uint8Array
      ? data
      : data instanceof ArrayBuffer
        ? new Uint8Array(data)
        : Buffer.from(String(data ?? ''), 'utf8');
  await fs.promises.writeFile(resolved, bytes);
  return { ok: true, path: resolved };
});

ipcMain.handle('fs:copyFile', async (_event, srcRaw, destRaw) => {
  const src = assertSafeAbsolutePath(srcRaw, 'source path');
  const dest = assertSafeAbsolutePath(destRaw, 'destination path');
  await fs.promises.mkdir(path.dirname(dest), { recursive: true });
  await fs.promises.copyFile(src, dest);
  return { ok: true, path: dest };
});

ipcMain.handle('fs:moveFile', async (_event, srcRaw, destRaw) => {
  const src = assertSafeAbsolutePath(srcRaw, 'source path');
  const dest = assertSafeAbsolutePath(destRaw, 'destination path');
  if (src.toLowerCase() === dest.toLowerCase()) {
    return { ok: true, path: dest };
  }
  if (!fs.existsSync(src)) {
    throw new Error(`Source file does not exist: ${src}`);
  }
  await fs.promises.mkdir(path.dirname(dest), { recursive: true });
  try {
    await fs.promises.rename(src, dest);
  } catch (err) {
    // Cross-volume fallback: copy then unlink only after size verification
    if (err && err.code === 'EXDEV') {
      const srcStat = await fs.promises.stat(src);
      await fs.promises.copyFile(src, dest);
      const destStat = await fs.promises.stat(dest);
      if (destStat.size !== srcStat.size) {
        await fs.promises.unlink(dest).catch(() => {});
        throw new Error('Cross-drive move verification failed (size mismatch).');
      }
      await fs.promises.unlink(src);
    } else {
      throw err;
    }
  }
  return { ok: true, path: dest };
});

ipcMain.handle('fs:deleteFile', async (_event, rawPath) => {
  const target = assertSafeAbsolutePath(rawPath, 'delete path');
  const st = await fs.promises.stat(target);
  if (st.isDirectory()) {
    throw new Error('Refusing recursive directory delete via fs:deleteFile');
  }
  await fs.promises.unlink(target);
  return { ok: true };
});

// ---------------------------------------------------------------------------
// Native OS Drag-Out & Clipboard (Windows CF_HDROP support)
// ---------------------------------------------------------------------------
ipcMain.on('drag:startNativeDrag', (event, filePaths) => {
  if (!Array.isArray(filePaths)) return;
  const validFiles = filePaths
    .slice(0, 64)
    .filter((p) => isNonEmptyString(p))
    .map((p) => path.resolve(p.trim()))
    .filter((p) => fs.existsSync(p));
  if (validFiles.length === 0) return;

  try {
    const icon = getDragIconPath();
    event.sender.startDrag({
      file: validFiles[0],
      files: validFiles,
      icon,
    });
  } catch {
    // Ignore drag errors on unsupported surfaces
  }
});

function buildWindowsDropFilesBuffer(filePaths) {
  // DROPFILES struct (20 bytes): pFiles(4), pt.x(4), pt.y(4), fNC(4), fWide(4)
  const joined = filePaths.join('\0') + '\0\0';
  const strBuf = Buffer.from(joined, 'utf16le');
  const header = Buffer.alloc(20);
  header.writeUInt32LE(20, 0); // pFiles offset
  header.writeUInt32LE(0, 4);  // pt.x
  header.writeUInt32LE(0, 8);  // pt.y
  header.writeUInt32LE(0, 12); // fNC
  header.writeUInt32LE(1, 16); // fWide = Unicode UTF-16LE
  return Buffer.concat([header, strBuf]);
}

ipcMain.handle('clipboard:copyFiles', async (_event, filePaths) => {
  if (!Array.isArray(filePaths)) return { ok: false, count: 0 };
  const validFiles = filePaths
    .slice(0, 100)
    .filter((p) => isNonEmptyString(p))
    .map((p) => path.resolve(p.trim()))
    .filter((p) => fs.existsSync(p));
  if (validFiles.length === 0) return { ok: false, count: 0 };

  if (process.platform === 'win32') {
    const dropBuf = buildWindowsDropFilesBuffer(validFiles);
    clipboard.writeBuffer('CF_HDROP', dropBuf);
    return { ok: true, count: validFiles.length };
  }
  clipboard.writeText(validFiles.join('\n'));
  return { ok: true, count: validFiles.length };
});

// ---------------------------------------------------------------------------
// External Editors (Photoshop / Lightroom / Camera Raw Filter)
// ---------------------------------------------------------------------------
function scanAdobeExecutable(candidates) {
  for (const dir of candidates) {
    if (!dir || !fs.existsSync(dir)) continue;
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const fullDir = path.join(dir, entry.name);
        for (const exe of ['Photoshop.exe', 'Lightroom.exe', 'lightroom.exe']) {
          const p = path.join(fullDir, exe);
          if (fs.existsSync(p)) {
            return { exe: exe.toLowerCase(), path: p };
          }
        }
      }
    } catch {
      // Ignore inaccessible directories
    }
  }
  return null;
}

ipcMain.handle('editors:scan', async () => {
  const roots = [
    process.env.ProgramFiles ? path.join(process.env.ProgramFiles, 'Adobe') : '',
    process.env['ProgramFiles(x86)'] ? path.join(process.env['ProgramFiles(x86)'], 'Adobe') : '',
  ].filter(Boolean);

  let photoshop = '';
  let lightroom = '';

  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    try {
      const entries = fs.readdirSync(root, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const lower = entry.name.toLowerCase();
        const fullDir = path.join(root, entry.name);
        if (!photoshop && lower.includes('photoshop')) {
          const p = path.join(fullDir, 'Photoshop.exe');
          if (fs.existsSync(p)) photoshop = p;
        }
        if (!lightroom && lower.includes('lightroom')) {
          const p1 = path.join(fullDir, 'Lightroom.exe');
          const p2 = path.join(fullDir, 'lightroom.exe');
          if (fs.existsSync(p1)) lightroom = p1;
          else if (fs.existsSync(p2)) lightroom = p2;
        }
      }
    } catch {
      // Ignore permission errors
    }
  }
  // Suppress unused helper lint warning if scanAdobeExecutable isn't needed
  void scanAdobeExecutable;
  return { ok: true, photoshop, lightroom };
});

ipcMain.handle('editors:browse', async (_event, editorKind) => {
  const isLr = String(editorKind || '').toLowerCase() === 'lightroom';
  const result = await dialog.showOpenDialog(mainWindow || undefined, {
    title: isLr ? 'Locate Adobe Lightroom executable' : 'Locate Adobe Photoshop executable',
    properties: ['openFile'],
    filters: [{ name: 'Executable Files', extensions: ['exe'] }],
  });
  if (result.canceled || !result.filePaths.length) {
    return { ok: false, canceled: true };
  }
  return { ok: true, path: result.filePaths[0] };
});

ipcMain.handle('editors:launch', async (_event, payload) => {
  if (!payload || typeof payload !== 'object') {
    return { ok: false, error: 'Invalid launch payload.' };
  }
  const exeRaw = payload.executablePath;
  if (!isNonEmptyString(exeRaw)) {
    return { ok: false, error: 'Configured editor executable path is empty.' };
  }
  const exePath = path.resolve(exeRaw.trim());
  if (process.platform === 'win32' && !exePath.toLowerCase().endsWith('.exe')) {
    return { ok: false, error: 'Editor path must point to an .exe file.' };
  }
  if (!fs.existsSync(exePath)) {
    return { ok: false, error: 'Configured editor executable was not found on disk.' };
  }

  const rawFiles = Array.isArray(payload.filePaths) ? payload.filePaths : [];
  const validFiles = rawFiles
    .slice(0, 32)
    .filter((p) => isNonEmptyString(p))
    .map((p) => path.resolve(p.trim()))
    .filter((p) => fs.existsSync(p));

  if (validFiles.length === 0) {
    return { ok: false, error: 'No readable photo files found to open.' };
  }

  const cameraRawFilter = Boolean(payload.cameraRawFilter);
  if (cameraRawFilter) {
    try {
      const scriptDir = path.join(os.tmpdir(), 'LumiRaw_Bridge', 'scripts');
      await fs.promises.mkdir(scriptDir, { recursive: true });
      const jsxPath = path.join(scriptDir, `open_acr_${Date.now()}.jsx`);
      const escapedPaths = validFiles.map((p) => JSON.stringify(p.replace(/\\/g, '/')));
      const jsx = [
        `var filesToOpen = [${escapedPaths.join(', ')}];`,
        'for (var i = 0; i < filesToOpen.length; i++) {',
        '  try {',
        '    var f = new File(filesToOpen[i]);',
        '    if (!f.exists) continue;',
        '    var doc = app.open(f);',
        '    if (i === 0 && doc) {',
        '      try { executeAction(stringIDToTypeID("Adobe Camera Raw Filter"), new ActionDescriptor(), DialogModes.ALL); } catch (acrErr) {}',
        '    }',
        '  } catch (e) {}',
        '}',
      ].join('\n');
      await fs.promises.writeFile(jsxPath, jsx, 'utf8');
      const child = spawn(exePath, [jsxPath], { detached: true, stdio: 'ignore', shell: false });
      child.unref();
      return { ok: true, fallback: false };
    } catch {
      const child = spawn(exePath, validFiles, { detached: true, stdio: 'ignore', shell: false });
      child.unref();
      return { ok: true, fallback: true };
    }
  }

  const child = spawn(exePath, validFiles, { detached: true, stdio: 'ignore', shell: false });
  child.unref();
  return { ok: true, fallback: false };
});

// ---------------------------------------------------------------------------
// App Lifecycle
// ---------------------------------------------------------------------------
app.whenReady().then(() => {
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.lumiraw.studio');
  }
  createMainWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
