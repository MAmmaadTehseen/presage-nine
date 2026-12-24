// Main process: one window, the SmartSpectra bridge, the key, saved sessions.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, ipcMain, session } = require('electron');
const { bindSmartSpectraIpc, SmartSpectraSDK } = require('@smartspectra/node-sdk/main');
const { trackReaders, waitForReaders } = require('./reader-shutdown.cjs');
const { createStore } = require('./store.cjs');

const root = path.join(__dirname, '..', '..');
const envFile = path.join(root, '.env');
if (!process.env.SMARTSPECTRA_API_KEY && fs.existsSync(envFile)) {
  try { process.loadEnvFile(envFile); } catch { console.error('Could not read .env.'); }
}
const apiKey = (process.env.SMARTSPECTRA_API_KEY || '').trim();

function option(name) {
  const args = process.argv.slice(1);
  const joined = args.find((a) => a.startsWith(`--${name}=`));
  if (joined) return joined.slice(name.length + 3);
  const at = args.indexOf(`--${name}`);
  if (at === -1) return null;
  const next = args[at + 1];
  return next && !next.startsWith('--') ? next : '';
}

// Replay is for development: it plays a saved signal file and never opens the camera.
function loadReplay() {
  const given = option('replay');
  if (given === null) return null;
  const file = path.resolve(given || path.join(root, 'fixtures', 'synthetic-count.json'));
  return {
    name: path.basename(file),
    speed: Math.min(20, Math.max(0.25, Number(option('speed')) || 1)),
    recording: JSON.parse(fs.readFileSync(file, 'utf8')),
  };
}

const page = path.join(root, 'src', 'renderer', 'index.html');
const fromOurPage = (event) => {
  if (!event.senderFrame || !event.senderFrame.url.startsWith('file://')) throw new Error('Not allowed.');
};

const readers = trackReaders(SmartSpectraSDK);
waitForReaders(app, readers);

app.whenReady().then(() => {
  let replay = null;
  let replayError = null;
  try { replay = loadReplay(); } catch (e) { replayError = `Could not open the replay file: ${e.message}`; }

  const store = createStore(path.join(app.getPath('userData'), 'sessions'));
  const handle = (name, fn) => ipcMain.handle(name, (event, ...args) => { fromOurPage(event); return fn(...args); });
  handle('nine:startup', () => ({ hasKey: apiKey !== '', replay, replayError, camera: option('camera') || '' }));
  handle('nine:key', () => apiKey);
  handle('nine:list', () => store.list());
  handle('nine:read', (id) => store.read(id));
  handle('nine:save', (recording) => readers.hold(store.save(recording)));
  handle('nine:remove', (id) => store.remove(id));
  handle('nine:remove-all', () => store.removeAll());

  // Camera only, for our own page only, and never in replay.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback, details) => {
    const types = details.mediaTypes || [];
    const cameraOnly = permission === 'media' && types.length === 1 && types[0] === 'video';
    callback(cameraOnly && !replay && (details.requestingUrl || '').startsWith('file://'));
  });

  const win = new BrowserWindow({
    width: 1180,
    height: 860,
    minWidth: 420,
    minHeight: 560,
    title: 'Nine',
    backgroundColor: '#15110d',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.bundle.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  // The SDK bridge can log at length; keep only real problems, and never the key.
  bindSmartSpectraIpc(win, {
    logger: (level, message) => {
      if (level === 'info') return;
      console.error(`[sdk ${level}] ${apiKey ? String(message).replaceAll(apiKey, '[key]') : message}`);
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.loadFile(page);
});

app.on('window-all-closed', () => app.quit());
