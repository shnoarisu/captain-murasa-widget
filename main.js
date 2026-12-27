const { app, BrowserWindow, Tray, Menu, nativeImage, screen, ipcMain, shell, dialog } = require('electron');
const { configure } = require('./codex-plugin/setup.cjs');
const releaseTag = 'v' + require('./package.json').version.split('.')[0];
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const STATUS_DIR = path.join(os.homedir(), '.gemini', 'murasa-widget');
const SOURCES_DIR = path.join(STATUS_DIR, 'sources');
const STATUS_FILE = path.join(STATUS_DIR, 'status.json');
const LEGACY_DSH_STATUS_FILE = path.join(os.homedir(), '.captain-murasa', 'status.json');
const SETTINGS_FILE = path.join(STATUS_DIR, 'settings.json');

const SIZES = {
  tiny:   { width: 130, height: 195, label: 'Tiny' },
  mini:   { width: 168, height: 245, label: 'Mini' },
  small:  { width: 205, height: 292, label: 'Small' },
  medium: { width: 255, height: 358, label: 'Medium' },
  large:  { width: 315, height: 438, label: 'Large' },
};

let mainWindow = null;
let tray = null;
let lastMergedSig = '';
let manualOverrideUntil = 0;
let dismissedBySource = new Map(); // sourceKey -> dismissed timestamp
let lastStatus = {
  source: '',
  state: 'idle',
  message: '',
  detail: '',
  sticky: false,
  bubbleDurationMs: 0,
  timestamp: Date.now(),
};

let settings = {
  size: 'mini',
  alwaysOnTop: true,
  soundEnabled: true,
  allWorkspaces: true,
  x: null,
  y: null,
};

function loadSettings() {
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      const saved = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
      settings = { ...settings, ...saved };
    }
  } catch {}
}

function saveSettings() {
  try {
    fs.mkdirSync(STATUS_DIR, { recursive: true });
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2), 'utf8');
  } catch {}
}

function getDefaultPosition(sizeKey) {
  const { width, height } = SIZES[sizeKey] || SIZES.medium;
  const workArea = screen.getPrimaryDisplay().workArea;
  return {
    x: Math.round(workArea.x + workArea.width - width - 24),
    y: Math.round(workArea.y + workArea.height - height - 20),
  };
}

function applyWindowBounds() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const { width, height } = SIZES[settings.size] || SIZES.medium;
  const [curX, curY] = mainWindow.getPosition();
  const [curW, curH] = mainWindow.getSize();
  // Anchor bottom-right when resizing so Murasa stays planted on the corner!
  const newX = curX + (curW - width);
  const newY = curY + (curH - height);
  mainWindow.setBounds({ x: newX, y: newY, width, height }, true);
  if (process.platform === 'win32') {
    mainWindow.setMaximizable(false);
    mainWindow.setBackgroundColor('#00000000');
  }
  settings.x = newX;
  settings.y = newY;
  saveSettings();
}

function pushStatus(statusObj) {
  lastStatus = statusObj;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('status-update', statusObj);
  }
  rebuildTrayMenu();
}

function pushSettings() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('settings-update', settings);
  }
  rebuildTrayMenu();
}

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function collectSourceStatuses() {
  const entries = [];
  // 1. Per-source files under ~/.gemini/murasa-widget/sources/*.json (Antigravity, DSH, Codex, etc.)
  try {
    if (fs.existsSync(SOURCES_DIR)) {
      for (const file of fs.readdirSync(SOURCES_DIR)) {
        if (!file.endsWith('.json')) continue;
        const parsed = readJsonSafe(path.join(SOURCES_DIR, file));
        if (parsed && typeof parsed === 'object' && parsed.state) {
          entries.push({
            key: file.replace(/\.json$/, ''),
            ...parsed,
          });
        }
      }
    }
  } catch {}

  // 2. Backward-compatible single status.json (only if its source isn't already represented in sources/)
  const legacy = readJsonSafe(STATUS_FILE);
  if (legacy && typeof legacy === 'object' && legacy.state) {
    const legacyKey = (legacy.source || 'legacy').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    if (!entries.some((e) => e.key === legacyKey || (legacy.source && e.source === legacy.source))) {
      entries.push({ key: legacyKey, ...legacy });
    }
  }

  // 3. Drop-in compatibility with ~/.captain-murasa/status.json (if a separate DSH bridge writes there)
  const altDsh = readJsonSafe(LEGACY_DSH_STATUS_FILE);
  if (altDsh && typeof altDsh === 'object' && altDsh.state) {
    if (!entries.some((e) => e.key === 'dsh' && (e.timestamp || 0) >= (altDsh.timestamp || 0))) {
      entries.push({ key: 'dsh-alt', source: altDsh.source || 'DeepSeek Harness', ...altDsh });
    }
  }

  return entries;
}

function selectMergedStatus(entries) {
  if (!entries.length) return null;
  const now = Date.now();
  const MAX_AGE_MS = 20 * 60 * 1000;

  const active = entries
    .filter((e) => !e.expiresAt || e.expiresAt > now)
    .map((e) => {
      const ts = Number(e.timestamp) || 0;
      const dismissedAt = dismissedBySource.get(e.key) || 0;
      const isDismissed = dismissedAt >= ts && ts > 0;
      const timedOut = !!e.expiresAt && e.bubbleDurationMs > 0 && now >= ts + e.bubbleDurationMs;
      const hidden = isDismissed || timedOut;
      return {
        ...e,
        timestamp: ts,
        // If user clicked bubble to dismiss this exact timestamp, suppress its sticky/bubble banner
        sticky: isDismissed ? false : Boolean(e.sticky),
        message: hidden ? '' : (e.message || ''),
        detail: hidden ? '' : (e.detail || ''),
        bubbleDurationMs: e.expiresAt && e.bubbleDurationMs ? Math.max(0,ts+e.bubbleDurationMs-now) : e.bubbleDurationMs,
      };
    })
    .filter((e) => e.sticky || (now - e.timestamp) < MAX_AGE_MS);

  if (!active.length) return null;

  // Priority 1: any active sticky permission/question prompt (newest wins)
  const stickyPerms = active
    .filter((e) => e.sticky && e.state === 'permission')
    .sort((a, b) => b.timestamp - a.timestamp);
  if (stickyPerms.length) return stickyPerms[0];

  // Priority 2: any currently working agent if newest event is older done/idle? Actually newest live event wins,
  // except a recent working state shouldn't be hidden by an older idle state.
  const nonIdle = active
    .filter((e) => e.state !== 'idle' || e.message)
    .sort((a, b) => b.timestamp - a.timestamp);
  if (nonIdle.length) return nonIdle[0];

  active.sort((a, b) => b.timestamp - a.timestamp);
  return active[0];
}

function readStatusFile() {
  if (Date.now() < manualOverrideUntil) return;
  try {
    const merged = selectMergedStatus(collectSourceStatuses());
    if (!merged) {
      if (lastMergedSig) {
        lastMergedSig = '';
        pushStatus({state:'idle', message:'', sticky:false, timestamp:Date.now()});
      }
      return;
    }
    const sig = JSON.stringify([merged.key, merged.source, merged.state, merged.message, merged.detail, merged.sticky, merged.timestamp]);
    if (sig === lastMergedSig) return;
    lastMergedSig = sig;
    pushStatus(merged);
  } catch {}
}

function startStatusWatcher() {
  const watchDirs = [STATUS_DIR, SOURCES_DIR, path.dirname(LEGACY_DSH_STATUS_FILE)];
  try {
    fs.mkdirSync(SOURCES_DIR, { recursive: true });
  } catch {}
  for (const dir of watchDirs) {
    try {
      if (!fs.existsSync(dir)) continue;
      fs.watch(dir, (_eventType, filename) => {
        if (!filename || filename.endsWith('.json')) {
          setTimeout(readStatusFile, 25);
        }
      });
    } catch {}
  }
  // Lightweight fallback poll (400ms) for rock-solid reliability across macOS & Windows
  setInterval(readStatusFile, 400);
}

function installCompanionPlugin() {
  const srcDir = path.join(__dirname, 'antigravity-plugin', 'captain-murasa-notifier');
  const dstDir = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'captain-murasa-notifier');
  try {
    fs.mkdirSync(dstDir, { recursive: true });
    fs.cpSync(srcDir, dstDir, { recursive: true, force: true });
    manualOverrideUntil = Date.now() + 7500;
    pushStatus({
      source: 'Antigravity',
      state: 'done',
      message: 'Antigravity notifier installed!',
      detail: 'Restart Antigravity if it does not show immediately.',
      sticky: false,
      bubbleDurationMs: 7000,
      timestamp: Date.now(),
    });
  } catch (err) {
    manualOverrideUntil = Date.now() + 8500;
    pushStatus({
      source: 'Antigravity',
      state: 'error',
      message: 'Antigravity install failed.',
      detail: String(err.message || err),
      sticky: false,
      bubbleDurationMs: 8000,
      timestamp: Date.now(),
    });
  }
}

function installDshPlugin() {
  const srcDir = path.join(__dirname, 'dsh-plugin', 'dsh-murasa-notifier');
  const profileDir = path.join(os.homedir(), '.dsh', 'profiles', 'desktop');
  const localDir = path.join(profileDir, 'local-plugins', 'dsh-murasa-notifier');
  const nmDir = path.join(profileDir, 'node_modules', 'dsh-murasa-notifier');
  const pkgPath = path.join(profileDir, 'package.json');
  try {
    if (!fs.existsSync(profileDir)) {
      throw new Error(`DSH desktop profile not found at ${profileDir}`);
    }
    fs.mkdirSync(localDir, { recursive: true });
    fs.cpSync(srcDir, localDir, { recursive: true, force: true });
    fs.mkdirSync(nmDir, { recursive: true });
    fs.cpSync(srcDir, nmDir, { recursive: true, force: true });
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      pkg.dependencies = pkg.dependencies || {};
      pkg.dependencies['dsh-murasa-notifier'] = 'file:./local-plugins/dsh-murasa-notifier';
      pkg.dsh = pkg.dsh || {};
      pkg.dsh.profile = pkg.dsh.profile || {};
      pkg.dsh.profile.bundles = Array.isArray(pkg.dsh.profile.bundles) ? pkg.dsh.profile.bundles : [];
      if (!pkg.dsh.profile.bundles.includes('dsh-murasa-notifier')) {
        pkg.dsh.profile.bundles.push('dsh-murasa-notifier');
      }
      fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
    }
    manualOverrideUntil = Date.now() + 7500;
    pushStatus({
      source: 'DeepSeek Harness',
      state: 'done',
      message: 'DSH notifier installed!',
      detail: 'Restart DeepSeek Harness to activate.',
      sticky: false,
      bubbleDurationMs: 7000,
      timestamp: Date.now(),
    });
  } catch (err) {
    manualOverrideUntil = Date.now() + 8500;
    pushStatus({
      source: 'DeepSeek Harness',
      state: 'error',
      message: 'DSH plugin install failed.',
      detail: String(err.message || err),
      sticky: false,
      bubbleDurationMs: 8000,
      timestamp: Date.now(),
    });
  }
}

async function configureCodex(install) {
  try {
    const result = configure(install);
    await dialog.showMessageBox({
      type: 'info', title: 'Captain Murasa · Codex',
      message: install ? 'Codex notifications installed' : 'Codex notifications removed',
      detail: (install
        ? 'Review the Captain Murasa commands in Settings > Hooks or run /hooks in the Codex CLI. Trust the commands, then start a new chat.'
        : 'Restart Codex to apply the change.') + '\n\n' + result.file +
        (result.backup ? '\nBackup saved to ' + result.backup : '')
    });
  } catch (e) {
    dialog.showErrorBox('Could not configure Codex notifications', String(e.message || e));
  }
}

function buildContextMenu() {
  const stateLabels = {
    idle: 'Sleepy Idle',
    awake: 'Awake',
    working: 'Working',
    permission: 'Needs Permission / Input',
    done: "Job's Done!",
    error: 'Error',
  };
  return Menu.buildFromTemplate([
    { label: `Captain Murasa ${releaseTag} · ${stateLabels[lastStatus.state] || lastStatus.state}`, enabled: false },
    {
      label: 'Bring to Front',
      click: () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          if (!mainWindow.isVisible()) mainWindow.show();
          mainWindow.focus();
        }
      },
    },
    { type: 'separator' },
    {
      label: 'Codex Notifications',
      submenu: [
        {label:'Install or Update Notifications', click: () => configureCodex(true)},
        {label:'Remove Notifications', click: () => configureCodex(false)},
        {type:'separator'},
        {label:'Test Completion Alert',click: () => pushStatus({
          source:'Codex',state:'done',message:'Turn complete!',sticky:false,
          bubbleDurationMs:5000,timestamp:Date.now()
        })},
      ],
    },
    {
      label: 'Test Notifications',
      submenu: [
        {
          label: 'I need permission!',
          click: () => pushStatus({
            state: 'permission',
            message: 'I need permission!',
            detail: 'Command needs approval in Antigravity',
            sticky: true,
            timestamp: Date.now(),
          }),
        },
        {
          label: "Captain, I've got a question!",
          click: () => pushStatus({
            state: 'permission',
            message: "Captain, I've got a question!",
            detail: 'Waiting for your choice in Antigravity',
            sticky: true,
            timestamp: Date.now(),
          }),
        },
        {
          label: "Job's done!",
          click: () => pushStatus({
            state: 'done',
            message: "Job's done!",
            detail: 'Ready for your next voyage',
            bubbleDurationMs: 12000,
            sticky: false,
            timestamp: Date.now(),
          }),
        },
        {
          label: 'Setting sail… (Working)',
          click: () => pushStatus({
            state: 'working',
            message: 'Setting sail…',
            bubbleDurationMs: 4000,
            sticky: false,
            timestamp: Date.now(),
          }),
        },
        {
          label: 'Hit a reef! (Error)',
          click: () => pushStatus({
            state: 'error',
            message: 'Hit a reef! Something errored.',
            bubbleDurationMs: 10000,
            sticky: false,
            timestamp: Date.now(),
          }),
        },
        {
          label: 'Nap Time (Sleepy Idle)',
          click: () => pushStatus({
            state: 'idle',
            message: '',
            sticky: false,
            bubbleDurationMs: 0,
            timestamp: Date.now(),
          }),
        },
      ],
    },
    {
      label: 'Widget Size',
      submenu: Object.entries(SIZES).map(([key, info]) => ({
        label: info.label,
        type: 'radio',
        checked: settings.size === key,
        click: () => {
          settings.size = key;
          applyWindowBounds();
          pushSettings();
        },
      })),
    },
    {
      label: 'Always on Top',
      type: 'checkbox',
      checked: settings.alwaysOnTop,
      click: (item) => {
        settings.alwaysOnTop = item.checked;
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.setAlwaysOnTop(settings.alwaysOnTop, process.platform === 'darwin' ? 'floating' : 'normal');
        }
        saveSettings();
        pushSettings();
      },
    },
    {
      label: 'Notification Chime',
      type: 'checkbox',
      checked: settings.soundEnabled,
      click: (item) => {
        settings.soundEnabled = item.checked;
        saveSettings();
        pushSettings();
      },
    },
    ...(process.platform === 'darwin' ? [{
      label: 'Show on All Spaces',
      type: 'checkbox',
      checked: settings.allWorkspaces,
      click: (item) => {
        settings.allWorkspaces = item.checked;
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.setVisibleOnAllWorkspaces(settings.allWorkspaces, { visibleOnFullScreen: true });
        }
        saveSettings();
      },
    }] : []),
    { type: 'separator' },
    {
      label: 'Reset Position (Bottom-Right)',
      click: () => {
        const pos = getDefaultPosition(settings.size);
        settings.x = pos.x;
        settings.y = pos.y;
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.setPosition(pos.x, pos.y, true);
        }
        saveSettings();
      },
    },
    {
      label: 'Install / Update Antigravity Notifier Plugin',
      click: installCompanionPlugin,
    },
    {
      label: 'Install / Update DeepSeek Harness Plugin',
      click: installDshPlugin,
    },
    {
      label: 'Open Status Folder',
      click: () => shell.openPath(STATUS_DIR),
    },
    { type: 'separator' },
    { label: 'Quit Captain Murasa', click: () => app.quit() },
  ]);
}

function rebuildTrayMenu() {
  if (tray) tray.setContextMenu(buildContextMenu());
}

function createWindow() {
  const { width, height } = SIZES[settings.size] || SIZES.medium;
  const defPos = getDefaultPosition(settings.size);
  const x = typeof settings.x === 'number' ? settings.x : defPos.x;
  const y = typeof settings.y === 'number' ? settings.y : defPos.y;

  mainWindow = new BrowserWindow({
    width,
    height,
    x,
    y,
    transparent: true,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    hasShadow: false,
    alwaysOnTop: settings.alwaysOnTop,
    // Hide from Windows/Linux taskbar so Murasa lives purely as a desktop widget + system tray icon
    // (matching macOS app.dock.hide()). Do NOT use `focusable: false` here: on Windows that sets
    // WS_EX_NOACTIVATE and Chromium swallows mouse clicks/drags via MA_NOACTIVATEANDEAT.
    skipTaskbar: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (process.platform === 'darwin') {
    mainWindow.setAlwaysOnTop(settings.alwaysOnTop, 'floating');
    mainWindow.setVisibleOnAllWorkspaces(settings.allWorkspaces, { visibleOnFullScreen: true });
  } else if (process.platform === 'win32') {
    // Workaround for Electron 35 on Windows (electron#46882 / #47440 / #47946):
    // transparent frameless windows can redraw a ~18-20px native gray title bar on blur.
    // Re-locking maximizable + refreshing transparent background prevents it without breaking input.
    mainWindow.on('blur', () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      mainWindow.setMaximizable(false);
      mainWindow.setBackgroundColor('#00000000');
    });
  }

  mainWindow.loadFile('renderer.html');

  mainWindow.on('moved', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const [nx, ny] = mainWindow.getPosition();
    settings.x = nx;
    settings.y = ny;
    saveSettings();
  });
}

function createTray() {
  const iconPath = path.join(__dirname, 'assets', 'tray-icon.png');
  let icon = nativeImage.createFromPath(iconPath);
  if (process.platform === 'darwin') {
    icon = icon.resize({ width: 18, height: 18 });
  }
  tray = new Tray(icon);
  tray.setToolTip(`Captain Murasa ${releaseTag} · Codex / Antigravity / DeepSeek Harness`);
  rebuildTrayMenu();
  tray.on('click', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isVisible()) mainWindow.focus();
      else mainWindow.show();
    }
  });
}

ipcMain.handle('get-initial-state', () => ({ status: lastStatus, settings }));
ipcMain.on('dismiss-bubble', () => {
  if (lastStatus.key && lastStatus.timestamp) {
    dismissedBySource.set(lastStatus.key, lastStatus.timestamp);
  }
  manualOverrideUntil = 0;
  lastStatus = { ...lastStatus, message: '', detail: '', sticky: false, bubbleDurationMs: 0 };
  rebuildTrayMenu();
  // Immediately check if another source has an active sticky prompt underneath
  setTimeout(readStatusFile, 30);
});
ipcMain.on('open-context-menu', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    buildContextMenu().popup({ window: mainWindow });
  }
});

// Single-instance lock so we never open duplicate Murasas
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (!mainWindow.isVisible()) mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    if (process.platform === 'darwin' && app.dock) {
      // Keep dock tidy like a native desktop widget (accessible via menu bar tray & right-click)
      app.dock.hide();
    }
    loadSettings();
    createWindow();
    createTray();
    readStatusFile();
    startStatusWatcher();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
