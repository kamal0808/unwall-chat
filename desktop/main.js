const { app, BrowserWindow, WebContentsView, ipcMain, shell, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { createCoalescer } = require('./coalesce');

const arg = (n) => (process.argv.find((a) => a.startsWith(`--${n}=`)) || '').slice(n.length + 3);
const CANVAS = arg('url') || process.env.UNWALL_URL || 'https://unwall.kamalkhatwani69.workers.dev/canvas';
const TEST_URL = arg('test-url');
const CANVAS_ORIGIN = new URL(CANVAS).origin;
const stateFile = path.join(app.getPath('userData'), 'window.json');

let win;
const panels = new Map();

const isHttps = (u) => { try { return new URL(u).protocol === 'https:'; } catch { return false; } };
const num = (v) => (Number.isFinite(v) ? v : 0);

function toBounds(r) {
  const z = win.webContents.getZoomFactor();
  return { x: Math.round(num(r.x) * z), y: Math.round(num(r.y) * z), width: Math.max(0, Math.round(num(r.width) * z)), height: Math.max(0, Math.round(num(r.height) * z)) };
}

const coalescer = createCoalescer((id, r) => {
  const v = panels.get(id);
  if (v) v.setBounds(toBounds(r));
}, (f) => setTimeout(f, 8));

function closePanel(id) {
  const v = panels.get(id);
  if (!v) return;
  coalescer.drop(id);
  panels.delete(id);
  if (win && !win.isDestroyed()) win.contentView.removeChildView(v);
  if (!v.webContents.isDestroyed()) v.webContents.close();
}

function openPanel(id, url, rect) {
  if (typeof id !== 'string' || !isHttps(url) || !rect) return;
  let v = panels.get(id);
  if (!v) {
    v = new WebContentsView({ webPreferences: { partition: 'persist:pages', sandbox: true, contextIsolation: true } });
    panels.set(id, v);
    win.contentView.addChildView(v);
    v.webContents.setWindowOpenHandler(({ url: u }) => {
      if (isHttps(u)) v.webContents.loadURL(u);
      return { action: 'deny' };
    });
    v.webContents.on('will-navigate', (e, u) => { if (!isHttps(u)) e.preventDefault(); });
  }
  v.setBounds(toBounds(rect));
  if (v.webContents.getURL() !== url) v.webContents.loadURL(url);
}

function loadState() {
  try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { return {}; }
}

function createWindow() {
  const s = loadState();
  win = new BrowserWindow({
    width: s.width || 1280, height: s.height || 800, x: s.x, y: s.y,
    webPreferences: { partition: 'persist:unwall', preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  });
  if (s.max) win.maximize();
  const save = () => {
    if (win.isDestroyed()) return;
    const b = win.getNormalBounds();
    try { fs.writeFileSync(stateFile, JSON.stringify({ ...b, max: win.isMaximized() })); } catch {}
  };
  win.on('resized', save); win.on('moved', save); win.on('close', save);

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isHttps(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, u) => {
    if (new URL(u).origin !== CANVAS_ORIGIN) { e.preventDefault(); if (isHttps(u)) shell.openExternal(u); }
  });
  win.webContents.on('did-start-navigation', (e) => { if (e.isMainFrame && !e.isSameDocument) [...panels.keys()].forEach(closePanel); });
  win.loadURL(CANVAS);
}

function setupPermissions() {
  const allowed = new Set(['media', 'notifications']);
  const ses = session.fromPartition('persist:unwall');
  const fromCanvas = (wc, url) => wc === win?.webContents && (() => { try { return new URL(url).origin === CANVAS_ORIGIN; } catch { return false; } })();
  ses.setPermissionRequestHandler((wc, perm, cb, details) => cb(allowed.has(perm) && fromCanvas(wc, details.requestingUrl)));
  ses.setPermissionCheckHandler((wc, perm, origin) => allowed.has(perm) && origin === CANVAS_ORIGIN);
  const pages = session.fromPartition('persist:pages');
  pages.setPermissionRequestHandler((wc, perm, cb) => cb(false));
}

ipcMain.on('panel:open', (e, id, url, rect) => { if (e.sender === win?.webContents) openPanel(id, url, rect); });
ipcMain.on('panel:move', (e, id, rect) => { if (e.sender === win?.webContents && panels.has(id) && rect) coalescer.push(id, rect); });
ipcMain.on('panel:close', (e, id) => { if (e.sender === win?.webContents) closePanel(id); });
ipcMain.on('panel:closeAll', (e) => { if (e.sender === win?.webContents) [...panels.keys()].forEach(closePanel); });

app.whenReady().then(async () => {
  setupPermissions();
  createWindow();
  if (TEST_URL) {
    await new Promise((r) => win.webContents.once('did-finish-load', r));
    await win.webContents.executeJavaScript(`window.unwallShell.open('t', ${JSON.stringify(TEST_URL)}, {x: 40, y: 80, width: 600, height: 400})`);
    await new Promise((r) => setTimeout(r, 4000));
    const img = await win.webContents.capturePage();
    const out = arg('out') || path.join(app.getPath('temp'), 'unwall-smoke.png');
    fs.writeFileSync(out, img.toPNG());
    const pv = panels.get('t');
    const pimg = pv ? await pv.webContents.capturePage() : null;
    if (pimg) fs.writeFileSync(out.replace(/\.png$/, '-panel.png'), pimg.toPNG());
    console.log('SMOKE', out, 'panel title:', pv && pv.webContents.getTitle(), 'bridge:', await win.webContents.executeJavaScript('JSON.stringify(Object.keys(window.unwallShell))'));
    app.quit();
  }
});
app.on('window-all-closed', () => app.quit());
