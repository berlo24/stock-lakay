// Assemble un nœud Stock Lakay : base locale + API + boucle de synchronisation (mode caisse).
import fs from 'node:fs';
import path from 'node:path';
import { Store, seedDemo, syncOnce, BusinessError } from '@stock-lakay/core';
import { createServer } from './http.js';

export function createApp(o) {
  fs.mkdirSync(o.dataDir, { recursive: true });
  const app = {
    mode: o.mode, hubUrl: o.hubUrl, syncKey: o.syncKey || 'demo-sync-key',
    backupDir: o.backupDir || path.join(o.dataDir, 'sauvegardes'), webDir: o.webDir,
    online: o.mode === 'hub', lastSyncAt: null, lastSyncError: null, lastReport: null, syncing: false,
  };
  app.store = new Store({
    path: path.join(o.dataDir, o.mode === 'hub' ? 'hub.db' : 'caisse.db'),
    deviceId: o.deviceId, deviceCode: o.deviceCode, mode: o.mode, isOnline: () => app.online,
  });
  if (o.seed) seedDemo(app.store);

  app.assertSyncKey = (req) => {
    if (req.headers['x-sync-key'] !== app.syncKey) throw new BusinessError('FORBIDDEN', 'Clé de synchronisation invalide');
  };

  const transport = {
    async push(ops) { return call('POST', '/sync/push', { ops }); },
    async pull(since) { return call('GET', `/sync/pull?since=${since}&device=${encodeURIComponent(app.store.deviceId)}`); },
  };
  async function call(method, p, body) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 15000);
    try {
      const r = await fetch(app.hubUrl.replace(/\/$/, '') + p, {
        method, signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'X-Sync-Key': app.syncKey },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!r.ok) throw new Error(`Hub ${r.status}`);
      return r.json();
    } finally { clearTimeout(t); }
  }

  app.syncNow = async () => {
    if (app.mode === 'hub') return { mode: 'hub' };
    if (!app.hubUrl) { app.online = false; return { error: 'Aucun service de synchronisation configuré' }; }
    if (app.syncing) return { busy: true };
    app.syncing = true;
    try {
      app.lastReport = await syncOnce(app.store, transport);
      app.online = true; app.lastSyncAt = app.store.clock(); app.lastSyncError = null;
      return app.lastReport;
    } catch (e) {
      app.online = false; app.lastSyncError = e.message;
      return { error: e.message };
    } finally { app.syncing = false; }
  };

  app.status = (user, deviceId) => {
    const s = app.store.settings();
    return {
      mode: app.mode, deviceId: deviceId || app.store.deviceId, nodeDeviceId: app.store.deviceId,
      online: app.online, pendingOps: app.store.pendingCount(), lastSyncAt: app.store.syncState('last_sync_at'), lastSyncError: app.lastSyncError,
      offlineSaleDeviceId: s.offlineSaleDeviceId, isOfflineSaleDevice: s.offlineSaleDeviceId === app.store.deviceId,
      storeName: s.storeName, defaultLanguage: s.defaultLanguage, rate: app.store.currentRate(), tax: s.tax, serverTime: app.store.clock(),
      user: user ? app.store.publicUser(user) : null,
    };
  };

  app.server = createServer(app);
  app.listen = (port, host = '0.0.0.0') => new Promise((res) => app.server.listen(port, host, () => res(app.server.address().port)));
  app.startSyncLoop = (ms = 5000) => {
    if (app.mode !== 'register') return;
    app.syncNow();
    app.timer = setInterval(() => app.syncNow(), ms);
  };
  app.close = () => new Promise((res) => { clearInterval(app.timer); app.server.close(() => { app.store.close(); res(); }); });
  return app;
}
