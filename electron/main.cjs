const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  shell,
  clipboard,
  nativeImage,
  protocol,
  screen,
} = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const { extractRawThumbnailFromDisk, extractRawFullResFromDisk } = require('./rawThumbExtractor.cjs');

// Prevent native image buffer accumulation in RAM when sharp is present in the bundle
try {
  const sharp = require('sharp');
  if (sharp && typeof sharp.cache === 'function') sharp.cache(false);
  if (sharp && typeof sharp.concurrency === 'function') sharp.concurrency(2);
} catch {
  // sharp is optional and not installed in all builds
}

const GITHUB_UPDATE_OWNER = 'haniscript-cmd';
const GITHUB_UPDATE_REPO = 'LumiRAW';
const GITHUB_UPDATE_FEED_URL = `https://github.com/${GITHUB_UPDATE_OWNER}/${GITHUB_UPDATE_REPO}/releases/latest/download`;

// Register safe custom protocol BEFORE app.whenReady()
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'lumi-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

/** @type {BrowserWindow | null} */
let mainWindow = null;
let allowAppClose = false;
let isQuitting = false;
let wasMaximizedBeforeFullscreen = false;
/** @type {import('electron').NativeImage | null} */
let cachedDragIcon = null;
/** @type {any} */
let autoUpdaterInstance = null;
let autoUpdaterWired = false;
/** @type {string[]} */
let pendingCliOpenPaths = [];

function extractOpenFolderArgs(argv) {
  if (!Array.isArray(argv)) return [];
  const candidates = [];
  const startIdx = app.isPackaged ? 1 : 2;
  for (let i = startIdx; i < argv.length; i++) {
    const raw = String(argv[i] || '').trim().replace(/^"+|"+$/g, '');
    if (!raw || raw.startsWith('-') || raw.startsWith('--')) continue;
    // Strip trailing backslash quirks from Windows "%V" / "%1" when quoted like "E:\"
    const cleaned = raw.length > 3 ? raw.replace(/[\\/]+$/, '') : raw;
    try {
      const resolved = path.resolve(cleaned);
      if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
        candidates.push(resolved);
      }
    } catch {
      // Ignore non-path CLI args
    }
  }
  return Array.from(new Set(candidates));
}

function enqueueOrDispatchCliPaths(paths) {
  if (!Array.isArray(paths) || paths.length === 0) return;
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed() && !mainWindow.webContents.isLoading()) {
    for (const p of paths) {
      mainWindow.webContents.send('cli:openPath', p);
    }
  } else {
    for (const p of paths) {
      if (!pendingCliOpenPaths.includes(p)) pendingCliOpenPaths.push(p);
    }
  }
}

function runRegAdd(keyPath, valueName, data) {
  return new Promise((resolve) => {
    const args = ['add', keyPath];
    if (valueName) args.push('/v', valueName);
    else args.push('/ve');
    args.push('/t', 'REG_SZ', '/d', data, '/f');
    const child = spawn('reg.exe', args, {
      windowsHide: true,
      shell: false,
      stdio: 'ignore',
    });
    child.on('error', () => resolve(false));
    child.on('close', (code) => resolve(code === 0));
  });
}

async function registerWindowsExplorerContextMenu() {
  if (process.platform !== 'win32' || !app.isPackaged) return;
  try {
    const exePath = process.execPath;
    if (!exePath || !fs.existsSync(exePath)) return;
    const iconVal = `${exePath},0`;
    const entries = [
      { key: 'HKCU\\Software\\Classes\\Directory\\shell\\LumiRAW', arg: '%1' },
      { key: 'HKCU\\Software\\Classes\\Directory\\Background\\shell\\LumiRAW', arg: '%V' },
      { key: 'HKCU\\Software\\Classes\\Drive\\shell\\LumiRAW', arg: '%1' },
    ];
    for (const entry of entries) {
      await runRegAdd(entry.key, '', 'Open in LumiRAW');
      await runRegAdd(entry.key, 'Icon', iconVal);
      await runRegAdd(`${entry.key}\\command`, '', `"${exePath}" "${entry.arg}"`);
    }
    writeMainLog('info', 'app', 'Registered Windows Explorer HKCU Open in LumiRAW context menu');
  } catch (err) {
    writeMainLog('warn', 'app', 'Failed to register Explorer context menu', err);
  }
}

async function copyDirectoryRecursiveVerified(srcDir, destDir) {
  await fs.promises.mkdir(destDir, { recursive: true });
  const entries = await fs.promises.readdir(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcEntry = path.join(srcDir, entry.name);
    const destEntry = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      await copyDirectoryRecursiveVerified(srcEntry, destEntry);
    } else if (entry.isFile()) {
      const srcStat = await fs.promises.stat(srcEntry);
      await fs.promises.copyFile(srcEntry, destEntry);
      const destStat = await fs.promises.stat(destEntry);
      if (destStat.size !== srcStat.size) {
        throw new Error(`Cross-drive directory move verification failed for ${entry.name}`);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Crash-Safe Auto-Saving Session Logger (main + renderer forwarding)
// ---------------------------------------------------------------------------
const MAX_MAIN_LOG_ENTRIES = 1200;
const SESSION_LOG_FLUSH_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes
/** @type {Array<{id:number,ts:number,source:string,level:string,category:string,message:string,detail?:string}>} */
let mainLogBuffer = [];
let nextLogId = 1;
const sessionStartedAt = Date.now();
let resolvedLogsDir = null;
let sessionLogFilename = null;
let sessionFlushTimer = null;

function formatLocalTimestamp(ts = Date.now()) {
  const d = new Date(ts);
  const pad2 = (n) => String(n).padStart(2, '0');
  const pad3 = (n) => String(n).padStart(3, '0');
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}.${pad3(d.getMilliseconds())}`;
}

function formatLocalFileStamp(ts = Date.now()) {
  const d = new Date(ts);
  const pad2 = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}_${pad2(d.getHours())}-${pad2(d.getMinutes())}-${pad2(d.getSeconds())}`;
}

function getSessionLogFilename() {
  if (!sessionLogFilename) {
    sessionLogFilename = `lumiraw-session-${formatLocalFileStamp(sessionStartedAt)}.log`;
  }
  return sessionLogFilename;
}

function getCandidateLogsDirs() {
  const dirs = [];
  if (app.isPackaged) {
    try {
      const exeDir = path.dirname(app.getPath('exe'));
      if (exeDir) dirs.push(path.join(exeDir, 'log'));
    } catch {
      // ignore exe lookup failure
    }
  }
  try {
    dirs.push(path.join(app.getPath('userData'), 'log'));
  } catch {
    dirs.push(path.join(os.tmpdir(), 'lumiraw-log'));
  }
  return dirs;
}

function getLogsDir() {
  if (resolvedLogsDir) return resolvedLogsDir;
  const candidates = getCandidateLogsDirs();
  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    try {
      fs.mkdirSync(candidate, { recursive: true });
      const probeFile = path.join(candidate, `.write-probe-${process.pid}`);
      fs.writeFileSync(probeFile, 'ok', 'utf8');
      try {
        fs.unlinkSync(probeFile);
      } catch {
        // ignore probe cleanup error
      }
      resolvedLogsDir = candidate;
      return resolvedLogsDir;
    } catch (err) {
      const code = err && err.code;
      // Fall back to userData/log on permission errors (EACCES/EPERM)
      if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') {
        continue;
      }
      if (i === candidates.length - 1) {
        resolvedLogsDir = candidate;
        return resolvedLogsDir;
      }
    }
  }
  resolvedLogsDir = candidates[candidates.length - 1];
  return resolvedLogsDir;
}

function getLogFilePath() {
  return path.join(getLogsDir(), getSessionLogFilename());
}

function formatMainLogLine(entry) {
  const localTs = formatLocalTimestamp(entry.ts);
  const lvl = String(entry.level || 'info').toUpperCase().padEnd(5, ' ');
  const src = String(entry.source || 'MAIN').padEnd(8, ' ');
  const cat = String(entry.category || 'app').toUpperCase().padEnd(9, ' ');
  const base = `[${localTs}] [${src}] [${lvl}] [${cat}] ${entry.message}`;
  return entry.detail ? `${base} | ${String(entry.detail).replace(/\s+/g, ' ').trim()}` : base;
}

function buildSessionLogSnapshotText(extraLines = []) {
  const header = [
    'LumiRaw Crash-Safe Session Diagnostics Log',
    `Session File: ${getSessionLogFilename()}`,
    `Session Started: ${formatLocalTimestamp(sessionStartedAt)}`,
    `Last Flushed: ${formatLocalTimestamp(Date.now())}`,
    `Entries: ${mainLogBuffer.length}`,
    `Platform: ${process.platform} (${process.arch}) Electron ${process.versions.electron || 'n/a'}`,
    '------------------------------------------------------------',
  ];
  const body = mainLogBuffer.map(formatMainLogLine);
  return [...header, ...body, ...extraLines].join('\n') + '\n';
}

function flushSessionLogSync(extraLines = []) {
  const content = buildSessionLogSnapshotText(extraLines);
  const candidates = resolvedLogsDir
    ? [resolvedLogsDir, ...getCandidateLogsDirs().filter((d) => d !== resolvedLogsDir)]
    : getCandidateLogsDirs();

  for (const dir of candidates) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const targetPath = path.join(dir, getSessionLogFilename());
      fs.writeFileSync(targetPath, content, 'utf8');
      resolvedLogsDir = dir;
      return { ok: true, path: targetPath };
    } catch (err) {
      const code = err && err.code;
      if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') {
        continue;
      }
      // Try next fallback directory anyway so crash dumps are never lost
    }
  }
  return { ok: false };
}

function startSessionLogAutoFlush() {
  if (sessionFlushTimer) return;
  sessionFlushTimer = setInterval(() => {
    flushSessionLogSync();
  }, SESSION_LOG_FLUSH_INTERVAL_MS);
  if (typeof sessionFlushTimer.unref === 'function') {
    sessionFlushTimer.unref();
  }
}

function recordLogEntry(payload) {
  const entry = {
    id: nextLogId++,
    ts: typeof payload.ts === 'number' && Number.isFinite(payload.ts) ? payload.ts : Date.now(),
    source: payload.source === 'RENDERER' ? 'RENDERER' : 'MAIN',
    level: ['debug', 'info', 'warn', 'error'].includes(payload.level) ? payload.level : 'info',
    category: ['import', 'preview', 'raw', 'window', 'drag', 'clipboard', 'error', 'app'].includes(
      payload.category
    )
      ? payload.category
      : 'app',
    message: String(payload.message ?? '').slice(0, 1000),
    detail: payload.detail ? String(payload.detail).slice(0, 4000) : undefined,
  };
  mainLogBuffer.push(entry);
  if (mainLogBuffer.length > MAX_MAIN_LOG_ENTRIES) {
    mainLogBuffer = mainLogBuffer.slice(mainLogBuffer.length - MAX_MAIN_LOG_ENTRIES);
  }
  if (entry.source === 'MAIN' && mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    try {
      mainWindow.webContents.send('logs:entry', entry);
    } catch {
      // ignore closed webContents
    }
  }
  return entry;
}

function writeMainLog(level, category, message, detail) {
  const detailStr =
    detail instanceof Error
      ? detail.stack || `${detail.name}: ${detail.message}`
      : detail !== undefined && detail !== null
        ? typeof detail === 'string'
          ? detail
          : (() => {
              try {
                return JSON.stringify(detail);
              } catch {
                return String(detail);
              }
            })()
        : undefined;
  return recordLogEntry({
    ts: Date.now(),
    source: 'MAIN',
    level,
    category,
    message,
    detail: detailStr,
  });
}

process.on('uncaughtException', (err) => {
  const entry = writeMainLog('error', 'error', 'Main process uncaughtException', err);
  flushSessionLogSync([`[CRASH] uncaughtException: ${entry.detail || entry.message}`]);
});

process.on('unhandledRejection', (reason) => {
  const entry = writeMainLog('error', 'error', 'Main process unhandledRejection', reason);
  flushSessionLogSync([`[CRASH] unhandledRejection: ${entry.detail || entry.message}`]);
});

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

const ALLOWED_MEDIA_MIME_TYPES = Object.freeze({
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
});

const ALLOWED_RAW_EXTENSIONS = new Set([
  '.nef', '.nrw', '.cr2', '.cr3', '.crw', '.arw', '.srf', '.sr2',
  '.dng', '.raf', '.orf', '.rw2', '.pef', '.srw', '.raw',
]);

function registerLumiMediaProtocol() {
  protocol.handle('lumi-media', async (request) => {
    try {
      const parsed = new URL(request.url);
      let rawPath = parsed.searchParams.get('path') || '';
      const isThumbRoute = parsed.pathname === '/thumb' || parsed.pathname === 'thumb';
      const isFullResRoute = parsed.pathname === '/fullres' || parsed.pathname === 'fullres';
      if (!rawPath && parsed.pathname && parsed.pathname !== '/' && parsed.pathname !== '/media' && !isThumbRoute && !isFullResRoute) {
        rawPath = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
      }
      if (!isNonEmptyString(rawPath)) {
        writeMainLog('warn', 'preview', 'lumi-media rejected empty path', request.url);
        return new Response('Missing path', { status: 400 });
      }
      const resolved = assertSafeAbsolutePath(rawPath, 'media path');
      const ext = path.extname(resolved).toLowerCase();

      if (isFullResRoute && ALLOWED_RAW_EXTENSIONS.has(ext)) {
        const res = await extractRawFullResFromDisk(resolved);
        if (!res.ok || !res.jpegBuffer) {
          writeMainLog('warn', 'raw', `lumi-media fullres failed [${ext.slice(1).toUpperCase()}] ${path.basename(resolved)}`, res.error || 'No displayable embedded JPEG');
          return new Response(res.error || 'No embedded full-res JPEG preview', { status: 404 });
        }
        writeMainLog('info', 'preview', `Served full-res RAW preview [${ext.slice(1).toUpperCase()}] ${path.basename(resolved)} (${res.width || 0}x${res.height || 0}, ${Math.round(res.jpegBuffer.byteLength / 1024)} KB)`);
        return new Response(res.jpegBuffer, {
          status: 200,
          headers: {
            'Content-Type': 'image/jpeg',
            'Content-Length': String(res.jpegBuffer.byteLength),
            'Cache-Control': 'private, max-age=180',
            'X-Lumi-Width': String(res.width || 0),
            'X-Lumi-Height': String(res.height || 0),
            'X-Lumi-Orientation': String(res.orientationDegrees || 0),
            'X-Lumi-Source': String(res.source || 'embedded-largest'),
          },
        });
      }

      if (isThumbRoute && ALLOWED_RAW_EXTENSIONS.has(ext)) {
        const res = await extractRawThumbnailFromDisk(resolved);
        if (!res.ok || !res.jpegBuffer) {
          writeMainLog('warn', 'raw', `lumi-media thumb failed [${ext.slice(1).toUpperCase()}] ${path.basename(resolved)}`, res.error || 'No displayable embedded JPEG');
          return new Response(res.error || 'No embedded JPEG preview', { status: 404 });
        }
        return new Response(res.jpegBuffer, {
          status: 200,
          headers: {
            'Content-Type': 'image/jpeg',
            'Content-Length': String(res.jpegBuffer.byteLength),
            'Cache-Control': 'private, max-age=600',
            'X-Lumi-Width': String(res.width || 0),
            'X-Lumi-Height': String(res.height || 0),
            'X-Lumi-Orientation': String(res.orientationDegrees || 0),
            'X-Lumi-Source': String(res.source || 'ifd-offset'),
          },
        });
      }

      const mimeType = ALLOWED_MEDIA_MIME_TYPES[ext];
      if (!mimeType) {
        writeMainLog('warn', 'preview', 'lumi-media blocked unsupported extension', resolved);
        return new Response('Unsupported media type', { status: 403 });
      }
      const stat = await fs.promises.stat(resolved);
      if (!stat.isFile()) {
        return new Response('Not a file', { status: 404 });
      }
      const data = await fs.promises.readFile(resolved);
      return new Response(data, {
        status: 200,
        headers: {
          'Content-Type': mimeType,
          'Content-Length': String(data.byteLength),
          'Cache-Control': 'private, max-age=300',
        },
      });
    } catch (err) {
      writeMainLog('error', 'preview', 'lumi-media failed to serve file', {
        url: request.url,
        error: err && err.message ? err.message : String(err),
      });
      return new Response('File not accessible', { status: 404 });
    }
  });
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
  if (cachedDragIcon) return cachedDragIcon;
  try {
    const ico = getAppIconPath();
    if (ico) {
      const img = nativeImage.createFromPath(ico);
      if (!img.isEmpty()) {
        cachedDragIcon = img.resize({ width: 32, height: 32 });
        return cachedDragIcon;
      }
    }
  } catch (err) {
    writeMainLog('warn', 'drag', 'Failed to cache drag icon', err);
  }
  cachedDragIcon = nativeImage.createEmpty();
  return cachedDragIcon;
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
    fullscreenable: true,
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
      writeMainLog('info', 'window', 'Main window shown');
      // Silent update check a few seconds after launch in packaged desktop builds
      if (app.isPackaged) {
        setTimeout(() => {
          void runUpdateCheck(true);
        }, 5000);
      }
    }
  });

  mainWindow.on('close', (event) => {
    if (allowAppClose || isQuitting) {
      writeMainLog('info', 'window', 'Main window closing (allowed)');
      return;
    }
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
    event.preventDefault();
    writeMainLog('info', 'window', 'Close requested; prompting renderer');
    mainWindow.webContents.send('window:closeRequested');
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    const reason = details ? `${details.reason || 'unknown'} (exitCode=${details.exitCode})` : 'unknown';
    writeMainLog('error', 'error', 'Renderer process gone', details);
    flushSessionLogSync([`[CRASH] render-process-gone: ${reason}`]);
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    allowAppClose = false;
  });

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('window:maximizedChanged', true);
  });
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('window:maximizedChanged', false);
  });
  mainWindow.on('enter-full-screen', () => {
    writeMainLog('info', 'window', 'Entered fullscreen');
    mainWindow?.webContents.send('window:fullscreenChanged', true);
  });
  mainWindow.on('leave-full-screen', () => {
    writeMainLog('info', 'window', 'Left fullscreen');
    mainWindow?.webContents.send('window:fullscreenChanged', false);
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

function forceCloseApp() {
  isQuitting = true;
  allowAppClose = true;
  writeMainLog('info', 'window', 'Force closing application');
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.destroy();
    }
  } catch (err) {
    writeMainLog('error', 'window', 'Error destroying main window', err);
  }
  app.quit();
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

ipcMain.handle('window:setFullscreen', (_event, flag) => {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  const target = Boolean(flag);
  try {
    const current = mainWindow.isFullScreen();
    if (target === current) return current;

    if (target) {
      wasMaximizedBeforeFullscreen = mainWindow.isMaximized();
      if (process.platform === 'win32' && wasMaximizedBeforeFullscreen) {
        // On frameless Windows windows, unmaximizing first avoids taskbar staying visible
        mainWindow.unmaximize();
      }
      const display = screen.getDisplayMatching(mainWindow.getBounds());
      if (process.platform === 'win32' && display && display.bounds) {
        mainWindow.setFullScreenable(true);
        mainWindow.setFullScreen(true);
        mainWindow.setBounds(display.bounds);
      } else {
        mainWindow.setFullScreenable(true);
        mainWindow.setFullScreen(true);
      }
      // Ensure frameless fullscreen renders above taskbar on Windows
      if (!mainWindow.isFullScreen()) {
        mainWindow.setFullScreen(true);
      }
    } else {
      mainWindow.setFullScreen(false);
      if (wasMaximizedBeforeFullscreen) {
        wasMaximizedBeforeFullscreen = false;
        setTimeout(() => {
          if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isFullScreen()) {
            mainWindow.maximize();
          }
        }, 40);
      }
    }
    const nextState = mainWindow.isFullScreen();
    writeMainLog('info', 'window', `window:setFullscreen(${target}) -> ${nextState}`);
    mainWindow.webContents.send('window:fullscreenChanged', nextState);
    return nextState;
  } catch (err) {
    writeMainLog('error', 'window', 'window:setFullscreen failed', err);
    return Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFullScreen());
  }
});

ipcMain.handle('window:isFullscreen', () => {
  return Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFullScreen());
});

ipcMain.handle('window:close', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  mainWindow.close();
  return true;
});

ipcMain.handle('window:confirmClose', () => {
  forceCloseApp();
  return true;
});

ipcMain.handle('window:force-close', () => {
  forceCloseApp();
  return true;
});

// ---------------------------------------------------------------------------
// Beta Diagnostics IPC
// ---------------------------------------------------------------------------
ipcMain.on('logs:append', (_event, payload) => {
  if (!payload || typeof payload !== 'object') return;
  recordLogEntry({
    ts: payload.ts,
    source: 'RENDERER',
    level: payload.level,
    category: payload.category,
    message: payload.message,
    detail: payload.detail,
  });
});

ipcMain.handle('logs:getAll', () => {
  return mainLogBuffer.slice();
});

ipcMain.handle('logs:clear', async () => {
  mainLogBuffer = [];
  flushSessionLogSync();
  return true;
});

ipcMain.handle('logs:flushNow', () => {
  return flushSessionLogSync();
});

ipcMain.handle('logs:openFolder', async () => {
  try {
    const dir = getLogsDir();
    await fs.promises.mkdir(dir, { recursive: true });
    const errMsg = await shell.openPath(dir);
    return errMsg === '';
  } catch {
    return false;
  }
});

ipcMain.handle('logs:export', async (_event, content) => {
  const stamp = formatLocalFileStamp();
  const opts = {
    title: 'Export LumiRaw Diagnostics Log',
    defaultPath: path.join(app.getPath('desktop'), `lumiraw-diagnostics-${stamp}.txt`),
    filters: [{ name: 'Text Log', extensions: ['txt', 'log'] }],
  };
  const result = mainWindow
    ? await dialog.showSaveDialog(mainWindow, opts)
    : await dialog.showSaveDialog(opts);
  if (result.canceled || !result.filePath) {
    return { ok: false, canceled: true };
  }
  await fs.promises.writeFile(result.filePath, String(content ?? ''), 'utf8');
  return { ok: true, path: result.filePath };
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

function normalizeFolderTargetPath(rawTarget) {
  if (typeof rawTarget !== 'string') return '';
  let trimmed = rawTarget.trim();
  if (!trimmed) return '';
  if (/^file:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      trimmed = decodeURIComponent(parsed.pathname);
      if (process.platform === 'win32' && /^\/[a-zA-Z]:/.test(trimmed)) {
        trimmed = trimmed.slice(1);
      }
    } catch {
      trimmed = trimmed.replace(/^file:\/+/i, '');
    }
  }
  trimmed = trimmed.replace(/\0/g, '').trim();
  if (!trimmed) return '';
  // Strip trailing slashes while preserving drive roots like C:\ or /
  if (process.platform === 'win32') {
    trimmed = trimmed.replace(/\//g, '\\');
    // Guard against bogus leading single-slash relative fragments like "\folder"
    if (/^\\[^\\]/.test(trimmed)) {
      trimmed = trimmed.replace(/^\\+/, '');
    }
    trimmed = /^[a-zA-Z]:\\+$/.test(trimmed) ? `${trimmed[0]}:\\` : trimmed.replace(/\\+$/, '');
  } else {
    trimmed = trimmed === '/' ? '/' : trimmed.replace(/\/+$/, '');
  }
  return trimmed;
}

function resolveCandidateFolderPath(targetPath) {
  const normalizedInput = normalizeFolderTargetPath(targetPath);
  if (!normalizedInput) return null;

  if (/^browser downloads$/i.test(normalizedInput) || /^downloads$/i.test(normalizedInput)) {
    return path.resolve(path.normalize(app.getPath('downloads')));
  }
  if (/^downloads[\\/]/i.test(normalizedInput)) {
    const rel = normalizedInput.replace(/^downloads[\\/]/i, '');
    const joined = path.resolve(path.normalize(path.join(app.getPath('downloads'), rel)));
    if (fs.existsSync(joined)) return joined;
    return path.resolve(path.normalize(app.getPath('downloads')));
  }

  // Strictly normalize Windows/native absolute path
  const isWinDrivePath = process.platform === 'win32' && /^[a-zA-Z]:\\/.test(normalizedInput);
  const isUncPath = process.platform === 'win32' && /^\\\\/.test(normalizedInput);
  if (isWinDrivePath || isUncPath || (process.platform !== 'win32' && path.isAbsolute(normalizedInput))) {
    const resolvedAbs = path.resolve(path.normalize(normalizedInput));
    if (fs.existsSync(resolvedAbs)) return resolvedAbs;
    const parentAbs = path.dirname(resolvedAbs);
    if (parentAbs && parentAbs !== resolvedAbs && fs.existsSync(parentAbs)) {
      return parentAbs;
    }
    return null;
  }

  // Bare folder label (e.g. "Contact_Sheets" or "Converted_JPEGs") or stripped "/folder" fragment
  const stripped = normalizedInput.replace(/^[/\\]+/, '');
  const safeBase = path.basename(stripped);
  const searchRoots = [
    app.getPath('downloads'),
    app.getPath('pictures'),
    app.getPath('desktop'),
    app.getPath('documents'),
    app.getPath('userData'),
  ];
  for (const root of searchRoots) {
    const direct = path.resolve(path.normalize(path.join(root, stripped)));
    if (fs.existsSync(direct)) return direct;
    if (safeBase && safeBase !== stripped) {
      const byBase = path.resolve(path.normalize(path.join(root, safeBase)));
      if (fs.existsSync(byBase)) return byBase;
    }
  }
  return null;
}

ipcMain.handle('fs:openFolderInExplorer', async (_event, targetPath) => {
  if (!isNonEmptyString(targetPath)) return false;
  const resolved = resolveCandidateFolderPath(targetPath);
  if (!resolved) {
    writeMainLog('warn', 'app', 'openFolderInExplorer could not resolve path on disk', {
      rawTarget: targetPath,
    });
    return false;
  }
  try {
    const normalized = path.resolve(path.normalize(resolved));
    if (!fs.existsSync(normalized)) {
      writeMainLog('warn', 'app', 'openFolderInExplorer resolved path missing on disk', {
        resolvedPath: normalized,
      });
      return false;
    }
    const stat = fs.statSync(normalized);
    if (stat.isFile()) {
      const parentDir = path.dirname(normalized);
      const errMsg = await shell.openPath(parentDir);
      if (errMsg === '') return true;
      shell.showItemInFolder(normalized);
      return true;
    }
    const errMsg = await shell.openPath(normalized);
    if (errMsg === '') return true;
    writeMainLog('warn', 'app', 'shell.openPath returned error, falling back to showItemInFolder', {
      resolvedPath: normalized,
      error: errMsg,
    });
    shell.showItemInFolder(normalized);
    return true;
  } catch (err) {
    writeMainLog('warn', 'app', 'openFolderInExplorer failed', {
      rawTarget: targetPath,
      resolvedPath: resolved,
      error: err?.message || String(err),
    });
    return false;
  }
});

ipcMain.handle('fs:revealInExplorer', async (_event, targetPath) => {
  if (!isNonEmptyString(targetPath)) {
    writeMainLog('warn', 'app', 'revealInExplorer called with empty targetPath', { resolvedPath: targetPath || '' });
    return false;
  }
  try {
    const resolved = assertSafeAbsolutePath(targetPath, 'reveal path');
    if (!fs.existsSync(resolved)) {
      writeMainLog('warn', 'app', 'revealInExplorer path does not exist on disk', { resolvedPath: resolved });
      return false;
    }
    shell.showItemInFolder(resolved);
    return true;
  } catch (err) {
    writeMainLog('warn', 'app', 'revealInExplorer failed', { resolvedPath: targetPath, error: err?.message || String(err) });
    return false;
  }
});

ipcMain.handle('shell:openExternal', async (_event, rawUrl) => {
  if (!isNonEmptyString(rawUrl)) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:' && parsed.protocol !== 'mailto:') {
      return false;
    }
    await shell.openExternal(parsed.toString());
    return true;
  } catch {
    return false;
  }
});

ipcMain.handle('cache:getSizeBytes', async () => {
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      return await mainWindow.webContents.session.getCacheSize();
    }
    return 0;
  } catch {
    return 0;
  }
});

ipcMain.handle('cache:clear', async () => {
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      await mainWindow.webContents.session.clearCache();
    }
    return true;
  } catch {
    return false;
  }
});

ipcMain.handle('fs:getDefaultProjectsDir', async () => {
  try {
    return path.join(app.getPath('documents'), 'LumiRAW Projects');
  } catch {
    return '';
  }
});

const SUPPORTED_SCAN_EXTS = new Set([
  '.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.tif', '.tiff',
  '.nef', '.nrw', '.cr2', '.cr3', '.crw', '.arw', '.srf', '.sr2',
  '.raf', '.dng', '.orf', '.rw2', '.pef', '.iiq', '.3fr', '.erf', '.srw', '.x3f',
  '.xmp',
]);

const SKIP_SCAN_DIRS = new Set([
  '.git', 'node_modules', '$recycle.bin', 'system volume information', '__macosx',
]);

ipcMain.handle('fs:scanDirectory', async (_event, rawDir, recursive = true) => {
  const rootDir = assertSafeAbsolutePath(rawDir, 'scan directory');
  const results = [];
  const MAX_FILES = 15000;
  const MAX_DEPTH = recursive ? 6 : 0;

  async function walk(currentDir, depth) {
    if (results.length >= MAX_FILES || depth > MAX_DEPTH) return;
    let entries = [];
    try {
      entries = await fs.promises.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (results.length >= MAX_FILES) break;
      const lowerName = entry.name.toLowerCase();
      if (entry.isDirectory()) {
        if (depth >= MAX_DEPTH) continue;
        if (lowerName.startsWith('.') || SKIP_SCAN_DIRS.has(lowerName)) continue;
        await walk(path.join(currentDir, entry.name), depth + 1);
      } else if (entry.isFile()) {
        const ext = path.extname(lowerName);
        if (!SUPPORTED_SCAN_EXTS.has(ext)) continue;
        const fullPath = path.join(currentDir, entry.name);
        try {
          const st = await fs.promises.stat(fullPath);
          results.push({
            name: entry.name,
            path: fullPath,
            relativePath: path.relative(rootDir, fullPath).replace(/\\/g, '/'),
            size: st.size,
            lastModified: Math.round(st.mtimeMs),
          });
        } catch {
          // Skip unreadable files
        }
      }
    }
  }

  await walk(rootDir, 0);
  writeMainLog('info', 'import', `fs:scanDirectory completed (${results.length} files)`, rootDir);
  return results;
});

ipcMain.handle('dialog:saveProject', async (_event, defaultName, defaultDir) => {
  const safeName = isNonEmptyString(defaultName)
    ? defaultName.trim().replace(/[<>:"/\\|?*]+/g, '_')
    : 'project.lumiraw';
  const fileName = safeName.toLowerCase().endsWith('.lumiraw') ? safeName : `${safeName}.lumiraw`;
  const opts = {
    title: 'Save LumiRaw Project',
    defaultPath:
      isNonEmptyString(defaultDir) && fs.existsSync(defaultDir)
        ? path.join(path.resolve(defaultDir), fileName)
        : path.join(app.getPath('documents'), fileName),
    filters: [{ name: 'LumiRaw Project', extensions: ['lumiraw'] }],
  };
  const result = mainWindow
    ? await dialog.showSaveDialog(mainWindow, opts)
    : await dialog.showSaveDialog(opts);
  if (result.canceled || !result.filePath) return null;
  return result.filePath;
});

ipcMain.handle('dialog:openProject', async (_event, defaultDir) => {
  const opts = {
    title: 'Open LumiRaw Project',
    properties: ['openFile'],
    filters: [{ name: 'LumiRaw Project', extensions: ['lumiraw'] }],
  };
  if (isNonEmptyString(defaultDir) && fs.existsSync(defaultDir)) {
    opts.defaultPath = path.resolve(defaultDir);
  }
  const result = mainWindow
    ? await dialog.showOpenDialog(mainWindow, opts)
    : await dialog.showOpenDialog(opts);
  if (result.canceled || !result.filePaths.length) return null;
  return result.filePaths[0];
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
  try {
    const buf = await fs.promises.readFile(resolved);
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  } catch (err) {
    writeMainLog('error', 'raw', `fs:readFile failed`, { path: resolved, error: err?.message || String(err) });
    throw err;
  }
});

ipcMain.handle('fs:readFileHead', async (_event, rawPath, maxBytes) => {
  const resolved = assertSafeAbsolutePath(rawPath, 'read head path');
  const limit = Math.max(1024, Math.min(2 * 1024 * 1024, Number(maxBytes) || 262144));
  let handle;
  try {
    handle = await fs.promises.open(resolved, 'r');
    const buf = Buffer.allocUnsafe(limit);
    const { bytesRead } = await handle.read(buf, 0, limit, 0);
    const slice = buf.subarray(0, bytesRead);
    return slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength);
  } catch (err) {
    writeMainLog('error', 'raw', `fs:readFileHead failed`, { path: resolved, error: err?.message || String(err) });
    throw err;
  } finally {
    if (handle) {
      await handle.close().catch(() => {});
    }
  }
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

ipcMain.handle('fs:renameDirectory', async (_event, oldRawPath, newNameRaw) => {
  try {
    const oldPath = assertSafeAbsolutePath(oldRawPath, 'directory path');
    const st = await fs.promises.stat(oldPath);
    if (!st.isDirectory()) {
      return { ok: false, error: 'Target path is not a directory.' };
    }
    const cleanName = String(newNameRaw || '')
      .trim()
      .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '')
      .replace(/\.+$/, '');
    if (!cleanName || cleanName === '.' || cleanName === '..') {
      return { ok: false, error: 'Please enter a valid folder name.' };
    }
    const parentDir = path.dirname(oldPath);
    const newPath = path.join(parentDir, cleanName);
    if (oldPath === newPath) {
      return { ok: true, oldPath, newPath, name: cleanName };
    }
    // Case-only rename on Windows/macOS is valid; otherwise block colliding folder names
    const isCaseOnlyRename = oldPath.toLowerCase() === newPath.toLowerCase();
    if (!isCaseOnlyRename && fs.existsSync(newPath)) {
      return { ok: false, error: `A folder named "${cleanName}" already exists here.` };
    }
    if (isCaseOnlyRename && process.platform === 'win32') {
      const tempPath = path.join(parentDir, `${cleanName}.__lumiraw_tmp_${Date.now()}`);
      await fs.promises.rename(oldPath, tempPath);
      await fs.promises.rename(tempPath, newPath);
    } else {
      await fs.promises.rename(oldPath, newPath);
    }
    writeMainLog('info', 'app', `Renamed folder on disk: ${path.basename(oldPath)} -> ${cleanName}`, newPath);
    return { ok: true, oldPath, newPath, name: cleanName };
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    writeMainLog('error', 'app', `fs:renameDirectory failed for ${oldRawPath}`, msg);
    return { ok: false, error: msg };
  }
});

ipcMain.handle('fs:moveDirectory', async (_event, srcRawPath, targetParentRawPath) => {
  try {
    const srcPath = assertSafeAbsolutePath(srcRawPath, 'source directory');
    const targetParentPath = assertSafeAbsolutePath(targetParentRawPath, 'target parent directory');
    const srcStat = await fs.promises.stat(srcPath);
    if (!srcStat.isDirectory()) {
      return { ok: false, error: 'Source path is not a directory.' };
    }
    const targetStat = await fs.promises.stat(targetParentPath);
    if (!targetStat.isDirectory()) {
      return { ok: false, error: 'Target destination is not a directory.' };
    }

    const normSrc = process.platform === 'win32' ? srcPath.toLowerCase() : srcPath;
    const normTarget = process.platform === 'win32' ? targetParentPath.toLowerCase() : targetParentPath;
    if (normSrc === normTarget) {
      return { ok: false, error: 'Cannot move a folder into itself.' };
    }
    const srcPrefix = normSrc.endsWith(path.sep) ? normSrc : `${normSrc}${path.sep}`;
    if (normTarget.startsWith(srcPrefix)) {
      return { ok: false, error: 'Cannot move a folder into one of its own subfolders.' };
    }

    const folderName = path.basename(srcPath);
    const destPath = path.join(targetParentPath, folderName);
    const normDest = process.platform === 'win32' ? destPath.toLowerCase() : destPath;
    if (normSrc === normDest) {
      return { ok: true, oldPath: srcPath, newPath: destPath };
    }
    if (fs.existsSync(destPath)) {
      return { ok: false, error: `A folder named "${folderName}" already exists in the destination.` };
    }

    try {
      await fs.promises.rename(srcPath, destPath);
    } catch (err) {
      if (err && err.code === 'EXDEV') {
        await copyDirectoryRecursiveVerified(srcPath, destPath);
        await fs.promises.rm(srcPath, { recursive: true, force: true });
      } else {
        throw err;
      }
    }
    writeMainLog('info', 'app', `Moved folder on disk: ${folderName} -> ${targetParentPath}`, destPath);
    return { ok: true, oldPath: srcPath, newPath: destPath };
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    writeMainLog('error', 'app', `fs:moveDirectory failed for ${srcRawPath} -> ${targetParentRawPath}`, msg);
    return { ok: false, error: msg };
  }
});

ipcMain.handle('fs:checkRemovableDrives', async (_event, paths) => {
  if (process.platform !== 'win32' || !Array.isArray(paths) || paths.length === 0) {
    return [];
  }
  const driveRoots = new Set();
  for (const p of paths) {
    if (!isNonEmptyString(p)) continue;
    const m = /^([A-Za-z]):[\\/]/.exec(p.trim());
    if (m) driveRoots.add(`${m[1].toUpperCase()}:`);
  }
  if (driveRoots.size === 0) return [];

  try {
    const removableSet = await new Promise((resolve) => {
      const child = spawn(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-WindowStyle',
          'Hidden',
          '-Command',
          'Get-CimInstance Win32_LogicalDisk -Filter "DriveType=2" | Select-Object -ExpandProperty DeviceID',
        ],
        { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'ignore'] }
      );
      let stdout = '';
      child.stdout.on('data', (chunk) => {
        stdout += String(chunk);
      });
      child.on('error', () => resolve(new Set()));
      child.on('close', () => {
        const set = new Set();
        for (const line of stdout.split(/\r?\n/)) {
          const trimmed = line.trim().toUpperCase();
          if (/^[A-Z]:$/.test(trimmed)) set.add(trimmed);
        }
        resolve(set);
      });
    });

    if (removableSet.size === 0) return [];
    return paths.filter((p) => {
      if (!isNonEmptyString(p)) return false;
      const m = /^([A-Za-z]):[\\/]/.exec(p.trim());
      return Boolean(m && removableSet.has(`${m[1].toUpperCase()}:`));
    });
  } catch {
    return [];
  }
});

ipcMain.handle('cli:consumeInitialPaths', async () => {
  const out = pendingCliOpenPaths.slice();
  pendingCliOpenPaths = [];
  return out;
});

// ---------------------------------------------------------------------------
// Native OS Drag-Out & Clipboard (Windows PowerShell SetFileDropList)
// ---------------------------------------------------------------------------
ipcMain.on('drag:startNativeDrag', (event, filePaths) => {
  if (!Array.isArray(filePaths)) return;
  const missingFiles = [];
  const validFiles = Array.from(
    new Set(
      filePaths
        .slice(0, 256)
        .filter((p) => isNonEmptyString(p))
        .map((p) => path.resolve(p.trim()))
        .filter((p) => {
          const exists = fs.existsSync(p);
          if (!exists) missingFiles.push(p);
          return exists;
        })
    )
  );
  if (validFiles.length === 0) {
    writeMainLog('warn', 'drag', 'startNativeDrag called with 0 existing disk paths', {
      requestedCount: filePaths.length,
      missingSample: missingFiles.slice(0, 3),
    });
    return;
  }

  try {
    const icon = getDragIconPath();
    writeMainLog('info', 'drag', `Starting native OS drag (${validFiles.length} file(s))`, validFiles[0]);
    event.sender.startDrag({
      file: validFiles[0],
      files: validFiles,
      icon,
    });
  } catch (err) {
    writeMainLog('error', 'drag', 'startNativeDrag failed', err);
  }
});

async function setWindowsFileDropClipboard(validFiles) {
  const tmpFile = path.join(
    os.tmpdir(),
    `lumiraw-clip-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`
  );
  try {
    await fs.promises.writeFile(tmpFile, JSON.stringify(validFiles), 'utf8');
    // Pass temp file path via environment variable to avoid any shell/quote injection
    const psScript = [
      'Add-Type -AssemblyName System.Windows.Forms',
      '$raw = Get-Content -LiteralPath $env:LUMIRAW_CLIP_JSON -Raw -Encoding UTF8',
      '$items = $raw | ConvertFrom-Json',
      '$col = New-Object System.Collections.Specialized.StringCollection',
      'foreach ($p in @($items)) { if ($p) { [void]$col.Add([string]$p) } }',
      'if ($col.Count -gt 0) { [System.Windows.Forms.Clipboard]::SetFileDropList($col) }',
    ].join('; ');

    await new Promise((resolve, reject) => {
      const child = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-STA', '-Command', psScript],
        {
          windowsHide: true,
          shell: false,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: { ...process.env, LUMIRAW_CLIP_JSON: tmpFile },
        }
      );
      let stderr = '';
      child.stderr.on('data', (chunk) => {
        stderr += String(chunk);
      });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`PowerShell exited with code ${code}: ${stderr.trim()}`));
      });
    });
  } finally {
    await fs.promises.rm(tmpFile, { force: true }).catch(() => {});
  }
}

ipcMain.handle('clipboard:copyFiles', async (_event, filePaths) => {
  if (!Array.isArray(filePaths)) return { ok: false, count: 0, error: 'Invalid file list' };
  const validFiles = filePaths
    .slice(0, 100)
    .filter((p) => isNonEmptyString(p))
    .map((p) => path.resolve(p.trim()))
    .filter((p) => fs.existsSync(p));
  if (validFiles.length === 0) {
    writeMainLog('warn', 'clipboard', 'copyFiles skipped: 0 readable disk paths');
    return { ok: false, count: 0, error: 'No readable disk paths found' };
  }

  try {
    if (process.platform === 'win32') {
      await setWindowsFileDropClipboard(validFiles);
      writeMainLog('info', 'clipboard', `Copied ${validFiles.length} file(s) via PowerShell SetFileDropList`);
      return { ok: true, count: validFiles.length };
    }
    clipboard.writeText(validFiles.join('\n'));
    writeMainLog('info', 'clipboard', `Copied ${validFiles.length} path(s) to clipboard`);
    return { ok: true, count: validFiles.length };
  } catch (err) {
    writeMainLog('error', 'clipboard', 'copyFiles failed', err);
    return { ok: false, count: 0, error: err && err.message ? err.message : String(err) };
  }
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
  const kind = String(editorKind || '').toLowerCase();
  const title =
    kind === 'lightroom'
      ? 'Locate Adobe Lightroom executable'
      : kind === 'photoshop'
        ? 'Locate Adobe Photoshop executable'
        : 'Locate external photo editor executable';
  const result = await dialog.showOpenDialog(mainWindow || undefined, {
    title,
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
  const missingFiles = [];
  const validFiles = rawFiles
    .slice(0, 500)
    .filter((p) => isNonEmptyString(p))
    .map((p) => path.resolve(p.trim()))
    .filter((p) => {
      const exists = fs.existsSync(p);
      if (!exists) missingFiles.push(p);
      return exists;
    });

  if (validFiles.length === 0) {
    writeMainLog('warn', 'app', 'editors:launch found 0 existing photo files on disk', {
      executablePath: exePath,
      requestedCount: rawFiles.length,
      missingSample: missingFiles.slice(0, 3),
    });
    return { ok: false, error: 'No readable photo files found to open.' };
  }

  const spawnFilesInBatches = async (files, chunkSize = 24, delayMs = 400) => {
    const safeSize = Math.max(1, Math.min(25, chunkSize));
    const chunks = [];
    for (let i = 0; i < files.length; i += safeSize) {
      chunks.push(files.slice(i, i + safeSize));
    }
    for (let idx = 0; idx < chunks.length; idx++) {
      const batch = chunks[idx];
      const child = spawn(exePath, batch, { detached: true, stdio: 'ignore', shell: false });
      child.unref();
      if (idx < chunks.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
    writeMainLog('info', 'app', `Launched external editor with ${files.length} file(s) in ${chunks.length} batch(es)`, {
      executablePath: exePath,
      batchSize: safeSize,
      totalFiles: files.length,
    });
  };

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
      await spawnFilesInBatches(validFiles, 24, 400);
      return { ok: true, fallback: true };
    }
  }

  await spawnFilesInBatches(validFiles, 24, 400);
  return { ok: true, fallback: false };
});

// ---------------------------------------------------------------------------
// Bounded Main-Process RAW Embedded Thumbnail Extraction (Prevents OOM)
// ---------------------------------------------------------------------------
ipcMain.handle('raw:extractThumb', async (_event, filePath) => {
  try {
    if (!isNonEmptyString(filePath)) {
      return { ok: false, error: 'Missing RAW file path' };
    }
    const resolved = assertSafeAbsolutePath(filePath, 'RAW path');
    const ext = path.extname(resolved).toLowerCase();
    if (!ALLOWED_RAW_EXTENSIONS.has(ext)) {
      return { ok: false, error: `Unsupported RAW extension: ${ext}` };
    }
    const res = await extractRawThumbnailFromDisk(resolved);
    const fmt = res.format || ext.slice(1).toUpperCase();
    if (!res.ok || !res.jpegBuffer) {
      writeMainLog('warn', 'raw', `No displayable embedded JPEG [${fmt}] ${path.basename(resolved)}`, res.error || 'source=none');
      return {
        ok: false,
        source: 'none',
        error: res.error || 'No displayable embedded JPEG preview found',
        fileSize: res.fileSize,
        exif: res.exif || {},
      };
    }
    return {
      ok: true,
      jpegBytes: new Uint8Array(res.jpegBuffer),
      width: res.width || 0,
      height: res.height || 0,
      orientation: res.orientation || 1,
      orientationDegrees: res.orientationDegrees || 0,
      embeddedHasExifOrientation: Boolean(res.embeddedHasExifOrientation),
      fileSize: res.fileSize || 0,
      source: res.source || 'ifd-offset',
      exif: res.exif || {},
    };
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    writeMainLog('error', 'raw', `raw:extractThumb failed for ${filePath}`, msg);
    return { ok: false, error: msg };
  }
});

// On-demand TRUE full-resolution preview endpoint for Loupe, Fullscreen, Split, and Compare.
// - Raster (JPEG / PNG / WebP / etc.): serves untouched original bytes (zero downscaling/recompression).
// - RAW (NEF / CR2 / CR3 / ARW / DNG / RAF / ORF / RW2 / etc.): extracts the single largest byte-size
//   displayable embedded JPEG (SOF0/SOF2, skipping SOF3 lossless raw sensor streams).
ipcMain.handle('raw:getFullResPreview', async (_event, filePath) => {
  try {
    if (!isNonEmptyString(filePath)) {
      return { ok: false, error: 'Missing file path' };
    }
    const resolved = assertSafeAbsolutePath(filePath, 'full-res preview path');
    const ext = path.extname(resolved).toLowerCase();

    const rasterMime = ALLOWED_MEDIA_MIME_TYPES[ext];
    if (rasterMime) {
      const stat = await fs.promises.stat(resolved);
      if (!stat.isFile()) {
        return { ok: false, error: 'Path is not a regular file' };
      }
      const data = await fs.promises.readFile(resolved);
      return {
        ok: true,
        jpegBytes: new Uint8Array(data),
        mimeType: rasterMime,
        width: 0,
        height: 0,
        orientation: 1,
        orientationDegrees: 0,
        fileSize: stat.size,
        source: 'original-file',
      };
    }

    if (!ALLOWED_RAW_EXTENSIONS.has(ext)) {
      return { ok: false, error: `Unsupported extension for full-res preview: ${ext}` };
    }

    const res = await extractRawFullResFromDisk(resolved);
    const fmt = res.format || ext.slice(1).toUpperCase();
    if (!res.ok || !res.jpegBuffer) {
      writeMainLog('warn', 'raw', `No full-res embedded JPEG [${fmt}] ${path.basename(resolved)}`, res.error || 'source=none');
      return {
        ok: false,
        source: 'none',
        error: res.error || 'No displayable full-res embedded JPEG found',
        fileSize: res.fileSize,
        exif: res.exif || {},
      };
    }

    writeMainLog(
      'info',
      'preview',
      `raw:getFullResPreview [${fmt}] ${path.basename(resolved)} -> ${res.width || 0}x${res.height || 0} (${Math.round(res.jpegBuffer.byteLength / 1024)} KB)`
    );

    return {
      ok: true,
      jpegBytes: new Uint8Array(res.jpegBuffer),
      mimeType: 'image/jpeg',
      width: res.width || 0,
      height: res.height || 0,
      orientation: res.orientation || 1,
      orientationDegrees: res.orientationDegrees || 0,
      embeddedHasExifOrientation: Boolean(res.embeddedHasExifOrientation),
      fileSize: res.fileSize || 0,
      source: res.source || 'embedded-largest',
      exif: res.exif || {},
    };
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    writeMainLog('error', 'raw', `raw:getFullResPreview failed for ${filePath}`, msg);
    return { ok: false, error: msg };
  }
});

// On-demand True-RAW bytes loader for deep-zoom LibRaw demosaic upgrade.
// Validates path, extension, and size cap (120 MB) and records decode telemetry in main log.
const MAX_TRUE_RAW_DECODE_BYTES = 120 * 1024 * 1024;
ipcMain.handle('raw:readRawForDecode', async (_event, filePath) => {
  try {
    if (!isNonEmptyString(filePath)) {
      return { ok: false, error: 'Missing RAW file path' };
    }
    const resolved = assertSafeAbsolutePath(filePath, 'true RAW decode path');
    const ext = path.extname(resolved).toLowerCase();
    if (!ALLOWED_RAW_EXTENSIONS.has(ext)) {
      return { ok: false, error: `Unsupported RAW extension: ${ext}` };
    }
    const stat = await fs.promises.stat(resolved);
    if (!stat.isFile()) {
      return { ok: false, error: 'Path is not a regular file' };
    }
    if (stat.size <= 0 || stat.size > MAX_TRUE_RAW_DECODE_BYTES) {
      return { ok: false, error: `RAW file size out of safe decode bounds (${stat.size} bytes)` };
    }
    const rawBuf = await fs.promises.readFile(resolved);
    writeMainLog(
      'info',
      'raw',
      `raw:readRawForDecode [${ext.slice(1).toUpperCase()}] ${path.basename(resolved)} (${Math.round(rawBuf.byteLength / (1024 * 1024) * 10) / 10} MB)`
    );
    return {
      ok: true,
      rawBytes: new Uint8Array(rawBuf),
      fileSize: stat.size,
      format: ext.slice(1).toUpperCase(),
    };
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    writeMainLog('error', 'raw', `raw:readRawForDecode failed for ${filePath}`, msg);
    return { ok: false, error: msg };
  }
});

// Developer Mode Quick Actions (unlocked via session-only passcode in renderer)
ipcMain.handle('dev:openDevTools', async () => {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  try {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
    writeMainLog('info', 'app', 'Opened detached DevTools via Developer Mode');
    return true;
  } catch (err) {
    writeMainLog('warn', 'app', 'Failed to open DevTools', err);
    return false;
  }
});

ipcMain.handle('dev:openUserDataFolder', async () => {
  try {
    const dir = app.getPath('userData');
    await fs.promises.mkdir(dir, { recursive: true });
    const errMsg = await shell.openPath(dir);
    return errMsg === '';
  } catch {
    return false;
  }
});

ipcMain.handle('dev:reloadWindow', async () => {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  try {
    mainWindow.webContents.reload();
    return true;
  } catch {
    return false;
  }
});

// ---------------------------------------------------------------------------
// Built-In GitHub Auto-Updater (electron-updater -> haniscript-cmd/LumiRAW)
// ---------------------------------------------------------------------------
function getCurrentAppVersion() {
  try {
    return app.getVersion() || '0.1.0';
  } catch {
    return '0.1.0';
  }
}

function sendUpdaterStatus(payload) {
  const full = {
    currentVersion: getCurrentAppVersion(),
    feedUrl: GITHUB_UPDATE_FEED_URL,
    ...payload,
  };
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send('updater:status', full);
  }
  return full;
}

function formatReleaseNotes(notes) {
  if (!notes) return undefined;
  if (typeof notes === 'string') return notes.slice(0, 1200);
  if (Array.isArray(notes)) {
    return notes
      .map((n) => (n && typeof n.note === 'string' ? n.note : ''))
      .filter(Boolean)
      .join('\n')
      .slice(0, 1200);
  }
  return undefined;
}

function getOrInitAutoUpdater() {
  if (!app.isPackaged) {
    return null;
  }
  if (autoUpdaterInstance) return autoUpdaterInstance;
  try {
    const { autoUpdater } = require('electron-updater');
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowDowngrade = false;
    autoUpdater.setFeedURL({
      provider: 'github',
      owner: GITHUB_UPDATE_OWNER,
      repo: GITHUB_UPDATE_REPO,
      releaseType: 'release',
    });

    if (!autoUpdaterWired) {
      autoUpdaterWired = true;
      autoUpdater.on('checking-for-update', () => {
        writeMainLog('info', 'app', `[Updater] Checking for updates at ${GITHUB_UPDATE_FEED_URL}`);
        sendUpdaterStatus({ state: 'checking', message: 'Checking GitHub Releases…' });
      });
      autoUpdater.on('update-available', (info) => {
        const ver = info && info.version ? String(info.version) : '';
        writeMainLog('info', 'app', `[Updater] Update available: v${ver}`, { feedUrl: GITHUB_UPDATE_FEED_URL });
        sendUpdaterStatus({
          state: 'available',
          version: ver,
          releaseNotes: formatReleaseNotes(info && info.releaseNotes),
          message: `LumiRaw v${ver} is available.`,
        });
      });
      autoUpdater.on('update-not-available', (info) => {
        const ver = info && info.version ? String(info.version) : getCurrentAppVersion();
        writeMainLog('info', 'app', `[Updater] Up to date (v${ver})`);
        sendUpdaterStatus({
          state: 'not-available',
          version: ver,
          message: `You're up to date (v${getCurrentAppVersion()}).`,
        });
      });
      autoUpdater.on('download-progress', (progress) => {
        const pct = Math.max(0, Math.min(100, Math.round((progress && progress.percent) || 0)));
        sendUpdaterStatus({
          state: 'downloading',
          progressPercent: pct,
          bytesPerSecond: progress && progress.bytesPerSecond,
          transferred: progress && progress.transferred,
          total: progress && progress.total,
          message: `Downloading update… ${pct}%`,
        });
      });
      autoUpdater.on('update-downloaded', (info) => {
        const ver = info && info.version ? String(info.version) : '';
        writeMainLog('info', 'app', `[Updater] Update downloaded and ready to install: v${ver}`);
        sendUpdaterStatus({
          state: 'downloaded',
          version: ver,
          progressPercent: 100,
          message: `Update v${ver} is ready to install.`,
        });
      });
      autoUpdater.on('error', (err) => {
        const msg = err && err.message ? err.message : String(err);
        writeMainLog('warn', 'app', '[Updater] Update error', msg);
        sendUpdaterStatus({
          state: 'error',
          message: msg.includes('ENOTFOUND') || msg.includes('ERR_INTERNET_DISCONNECTED')
            ? 'Offline — unable to reach GitHub Releases.'
            : msg,
        });
      });
    }

    autoUpdaterInstance = autoUpdater;
    return autoUpdaterInstance;
  } catch (err) {
    writeMainLog('warn', 'app', '[Updater] Failed to initialize electron-updater', err);
    return null;
  }
}

async function runUpdateCheck(silent = false) {
  if (!app.isPackaged) {
    const status = {
      state: 'dev-disabled',
      currentVersion: getCurrentAppVersion(),
      feedUrl: GITHUB_UPDATE_FEED_URL,
      message: `Auto-updates are checked in the installed Windows app (${GITHUB_UPDATE_OWNER}/${GITHUB_UPDATE_REPO}).`,
    };
    if (!silent) sendUpdaterStatus(status);
    return status;
  }

  const updater = getOrInitAutoUpdater();
  if (!updater) {
    const status = {
      state: 'error',
      currentVersion: getCurrentAppVersion(),
      feedUrl: GITHUB_UPDATE_FEED_URL,
      message: 'Updater module is unavailable in this build.',
    };
    sendUpdaterStatus(status);
    return status;
  }

  try {
    writeMainLog('info', 'app', `[Updater] ${silent ? 'Silent' : 'Manual'} update check started (current v${getCurrentAppVersion()})`, {
      feedUrl: GITHUB_UPDATE_FEED_URL,
    });
    const result = await updater.checkForUpdates();
    const nextVer = result && result.updateInfo && result.updateInfo.version ? String(result.updateInfo.version) : '';
    const isNewer = Boolean(nextVer && nextVer !== getCurrentAppVersion());
    return {
      state: isNewer ? 'available' : 'not-available',
      currentVersion: getCurrentAppVersion(),
      version: nextVer || getCurrentAppVersion(),
      feedUrl: GITHUB_UPDATE_FEED_URL,
      message: isNewer ? `LumiRaw v${nextVer} is available.` : `You're up to date (v${getCurrentAppVersion()}).`,
    };
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    writeMainLog('warn', 'app', '[Updater] checkForUpdates failed', msg);
    const status = {
      state: 'error',
      currentVersion: getCurrentAppVersion(),
      feedUrl: GITHUB_UPDATE_FEED_URL,
      message: msg.includes('ENOTFOUND') || msg.includes('ERR_INTERNET_DISCONNECTED')
        ? 'Offline — unable to reach GitHub Releases.'
        : msg,
    };
    if (!silent) sendUpdaterStatus(status);
    return status;
  }
}

ipcMain.handle('updater:getVersion', async () => getCurrentAppVersion());

ipcMain.handle('updater:check', async () => runUpdateCheck(false));

ipcMain.handle('updater:download', async () => {
  const updater = getOrInitAutoUpdater();
  if (!updater) {
    return { ok: false, error: 'Updates are only available in the installed Windows app.' };
  }
  try {
    writeMainLog('info', 'app', '[Updater] Downloading update package...');
    await updater.downloadUpdate();
    return { ok: true };
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    writeMainLog('error', 'app', '[Updater] downloadUpdate failed', msg);
    return { ok: false, error: msg };
  }
});

ipcMain.handle('updater:installNow', async () => {
  const updater = getOrInitAutoUpdater();
  if (!updater) {
    return { ok: false, error: 'Updates are only available in the installed Windows app.' };
  }
  try {
    writeMainLog('info', 'app', '[Updater] Installing downloaded update and restarting...');
    allowAppClose = true;
    isQuitting = true;
    setImmediate(() => {
      updater.quitAndInstall(true, true);
    });
    return { ok: true };
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    writeMainLog('error', 'app', '[Updater] quitAndInstall failed', msg);
    return { ok: false, error: msg };
  }
});

ipcMain.handle('updater:setAutoInstallOnQuit', async (_event, enabled) => {
  const updater = getOrInitAutoUpdater();
  if (!updater) return false;
  try {
    updater.autoInstallOnAppQuit = Boolean(enabled);
    return true;
  } catch {
    return false;
  }
});

// ---------------------------------------------------------------------------
// App Lifecycle & Single-Instance Lock (Windows Explorer Launch Support)
// ---------------------------------------------------------------------------
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  pendingCliOpenPaths = extractOpenFolderArgs(process.argv);

  app.on('second-instance', (_event, argv) => {
    const incoming = extractOpenFolderArgs(argv);
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
    if (incoming.length > 0) {
      enqueueOrDispatchCliPaths(incoming);
    }
  });

  app.on('before-quit', () => {
    isQuitting = true;
    allowAppClose = true;
    writeMainLog('info', 'window', 'App before-quit triggered');
    flushSessionLogSync();
  });

  app.whenReady().then(() => {
    if (process.platform === 'win32') {
      app.setAppUserModelId('com.lumiraw.studio');
    }
    startSessionLogAutoFlush();
    registerLumiMediaProtocol();
    registerWindowsExplorerContextMenu();
    writeMainLog('info', 'app', 'LumiRaw Electron ready', {
      platform: process.platform,
      electron: process.versions.electron,
      logsDir: getLogsDir(),
      sessionLogFile: getSessionLogFilename(),
      userData: app.getPath('userData'),
      cliPaths: pendingCliOpenPaths,
    });
    flushSessionLogSync();
    createMainWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
    });
  });

  app.on('window-all-closed', () => {
    flushSessionLogSync();
    if (process.platform !== 'darwin') app.quit();
  });
}
