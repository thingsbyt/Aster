const fs = require('node:fs');
const path = require('node:path');
const pkg = require('./package.json');
const {configureProfile} = require('./desktop-platform');

const LUMEN_BRAND = Object.freeze({
  appName: 'Aster',
  appUserModelId: 'local.aster.desktop',
  version: String(pkg.version || '0.1.0'),
  tagline: 'Local agent workspace with measured strategy trials',
  description: 'Aster pairs a local LLM with a privacy-first browser, optional isolated Python sandbox, and Defender autonomous protection, stored entirely on your computer.'
});

function resolveLumenIconPath(baseDir = __dirname, platform = process.platform) {
  const assetsDir = path.join(baseDir, 'assets');
  const candidates = platform === 'win32'
    ? ['aster-icon.ico', 'aster-icon-256.png', 'aster-icon.png']
    : ['aster-icon.png', 'aster-icon-256.png', 'aster-icon.ico'];
  for (const name of candidates) {
    const full = path.join(assetsDir, name);
    if (fs.existsSync(full)) return full;
  }
  return path.join(assetsDir, platform === 'win32' ? 'aster-icon.ico' : 'aster-icon.png');
}

// No temporary switch to a legacy profile. Native storage and Chromium use
// the same private directory from the start, before the single-instance lock.
function applyLumenIdentity(app, { isSmoke = false, platform = process.platform } = {}) {
  if (!app) return { appName: LUMEN_BRAND.appName, userData: null };
  if (!isSmoke) return configureProfile(app,'desktop',platform);
  app.setName(LUMEN_BRAND.appName);
  return {appName:LUMEN_BRAND.appName,userData:app.getPath('userData'),appUserModelId:null};
}

function buildLumenMenuTemplate({
  platform = process.platform,
  onAction = () => {},
  onOpenWorkspace = () => {},
  onReloadWindow = () => {},
  onToggleDevTools = () => {},
  onAbout = () => {}
} = {}) {
  const isMac = platform === 'darwin';

  const template = [];
  if (isMac) {
    template.push({
      label: LUMEN_BRAND.appName,
      submenu: [
        { label: `About ${LUMEN_BRAND.appName}`, click: () => onAbout() },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide', label: `Hide ${LUMEN_BRAND.appName}` },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit', label: `Quit ${LUMEN_BRAND.appName}` }
      ]
    });
  }

  template.push(
    {
      label: 'File',
      submenu: [
        { label: 'New Chat', accelerator: 'CmdOrCtrl+N', click: () => onAction('new-chat') },
        { label: 'Open Workspace Folder', click: () => onOpenWorkspace() },
        { type: 'separator' },
        ...(isMac
          ? [{ role: 'close' }]
          : [{ role: 'quit', label: `Quit ${LUMEN_BRAND.appName}`, accelerator: 'Alt+F4' }])
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' }
      ]
    },
    {
      label: 'Workspace',
      submenu: [
        { label: 'Project & Evidence Log', accelerator: 'CmdOrCtrl+Shift+P', click: () => onAction('open-project') },
        { label: 'Sites & Approvals', click: () => onAction('open-sites') },
        { label: 'Memory & Skills', click: () => onAction('open-saved') },
        { label: 'Defender Observatory', click: () => onAction('open-defender') },
        { label: 'Your private profile', click: () => onAction('open-profile') }
      ]
    },
    {
      label: 'View',
      submenu: [
        { label: 'Toggle Dark / Light Theme', click: () => onAction('toggle-theme') },
        { type: 'separator' },
        { label: 'Reload Aster', accelerator: 'CmdOrCtrl+R', click: () => onReloadWindow() },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { type: 'separator' },
        { label: 'Toggle Developer Tools', accelerator: isMac ? 'Alt+Command+I' : 'Ctrl+Shift+I', click: () => onToggleDevTools() }
      ]
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        ...(isMac ? [{ role: 'zoom' }, { type: 'separator' }, { role: 'front' }] : [{ role: 'close' }])
      ]
    },
    {
      label: 'Help',
      submenu: [
        { label: `About ${LUMEN_BRAND.appName}`, click: () => onAbout() }
      ]
    }
  );

  return template;
}

// Electron raises the old window when another release owns this profile.
// Warn in the new process, since the old build may predate this check.
function acquireProfile(app, dialog, focus) {
  if (app.requestSingleInstanceLock()) {
    app.on('second-instance', focus);
    return true;
  }
  const version = LUMEN_BRAND.version;
  try {
    dialog.showErrorBox('Aster ' + version + ' did not start a new session',
      'Another Aster window has this profile open. Its version stays active.\n\n' +
      'If the window shows ' + version + ', keep using it. If the version is missing or different, finish any running task, close Aster, then open Aster ' + version + ' again.');
  } finally {
    app.quit();
  }
  return false;
}

module.exports = {
  acquireProfile,
  LUMEN_BRAND,
  resolveLumenIconPath,
  applyLumenIdentity,
  buildLumenMenuTemplate
};
