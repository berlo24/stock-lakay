// Application Windows de la caisse principale.
// Elle embarque un nœud Stock Lakay complet (SQLite local + API sur 127.0.0.1) : recherche, vente en espèces,
// mise à jour du stock et reçu fonctionnent sans Internet ; les opérations partent vers le service de
// synchronisation dès qu'il est joignable.
import { app, BrowserWindow, Menu, shell, dialog } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '@stock-lakay/server/app';

const here = path.dirname(fileURLToPath(import.meta.url));
let node, win;

const DEFAULTS = { hubUrl: '', syncKey: '', deviceId: 'caisse-principale', deviceCode: 'C1', port: 4100, seed: true };
function loadConfig() {
  const file = path.join(app.getPath('userData'), 'config.json');
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(DEFAULTS, null, 2));
  return { file, ...DEFAULTS, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
}

// Version Microsoft Store (MSIX) : Windows range les fichiers écrits dans %APPDATA% dans un dossier privé du paquet.
// L'application les voit à l'adresse habituelle, mais l'Explorateur et le Bloc-notes non : on leur donne le vrai chemin.
function cheminVisible(p) {
  if (!process.windowsStore || !process.env.APPDATA || !process.env.LOCALAPPDATA) return p;
  // dossier d'installation : ...\WindowsApps\<Nom>_<Version>_<Archi>_<Ressource>_<IdEditeur>\...
  const dossier = path.basename(path.dirname(process.execPath));
  const parts = dossier.split('_');
  if (parts.length < 5) return p;
  const familleDuPaquet = `${parts[0]}_${parts[parts.length - 1]}`;
  const roaming = path.resolve(process.env.APPDATA);
  if (!path.resolve(p).toLowerCase().startsWith(roaming.toLowerCase())) return p;
  const reel = path.join(process.env.LOCALAPPDATA, 'Packages', familleDuPaquet, 'LocalCache', 'Roaming', path.relative(roaming, path.resolve(p)));
  return fs.existsSync(reel) ? reel : p;
}

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

app.whenReady().then(async () => {
  const cfg = loadConfig();
  node = createApp({
    mode: 'register', dataDir: path.join(app.getPath('userData'), 'donnees'),
    backupDir: path.join(app.getPath('documents'), 'Stock Lakay', 'Sauvegardes'),
    webDir: path.join(here, 'web'), deviceId: cfg.deviceId, deviceCode: cfg.deviceCode,
    hubUrl: cfg.hubUrl || undefined, syncKey: cfg.syncKey || undefined, seed: cfg.seed,
  });
  let port;
  try { port = await node.listen(cfg.port, '127.0.0.1'); } catch (e) {
    dialog.showErrorBox('Stock Lakay', `Impossible de démarrer la caisse locale sur le port ${cfg.port} : ${e.message}`);
    app.quit(); return;
  }
  node.startSyncLoop(5000);
  const origin = `http://127.0.0.1:${port}`;

  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Fichier', submenu: [
      { label: 'Ouvrir la configuration (adresse du service, identifiant de caisse)', click: () => shell.openPath(cheminVisible(cfg.file)) },
      { label: 'Ouvrir le dossier des sauvegardes', click: () => { fs.mkdirSync(node.backupDir, { recursive: true }); shell.openPath(node.backupDir); } },
      { label: 'Ouvrir le dossier des données', click: () => shell.openPath(cheminVisible(app.getPath('userData'))) },
      { type: 'separator' }, { role: 'quit', label: 'Quitter' },
    ] },
    { label: 'Affichage', submenu: [{ role: 'reload', label: 'Recharger' }, { role: 'togglefullscreen', label: 'Plein écran' }, { role: 'zoomIn', label: 'Agrandir' }, { role: 'zoomOut', label: 'Réduire' }, { role: 'resetZoom', label: 'Taille normale' }] },
  ]));

  win = new BrowserWindow({ width: 1366, height: 820, minWidth: 1000, minHeight: 640, title: 'Stock Lakay', webPreferences: { contextIsolation: true, sandbox: true } });
  // fenêtres de reçu (même origine) autorisées ; liens externes ouverts dans le navigateur
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(origin) || url === 'about:blank' || url === '') return { action: 'allow' };
    shell.openExternal(url);
    return { action: 'deny' };
  });
  win.loadURL(origin);
});

app.on('window-all-closed', () => app.quit());
app.on('before-quit', async (e) => {
  if (node) { e.preventDefault(); const n = node; node = null; await n.close().catch(() => {}); app.quit(); }
});
