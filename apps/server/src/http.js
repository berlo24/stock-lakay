// API HTTP minimale (node:http, sans framework). La même application sert :
//  - le hub (service de synchronisation du magasin, utilisé en direct par les téléphones Android) ;
//  - la caisse principale (nœud local embarqué dans l'application Windows, fonctionne sans Internet).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import * as core from '@stock-lakay/core';
import { receiptPdf } from './pdf.js';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };

export function createServer(app) {
  const { store } = app;
  const routes = [];
  const route = (method, pattern, handler, { auth = true } = {}) => {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
    routes.push({ method, re, keys, handler, auth });
  };
  const send = (res, status, body, type = 'application/json; charset=utf-8', extra = {}) => {
    res.writeHead(status, { 'Content-Type': type, ...extra });
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };
  const deviceOf = (req) => String(req.headers['x-device-id'] || store.deviceId).slice(0, 64);

  // ----- session -----
  route('POST', '/api/login', (req) => store.login(req.body.username, req.body.pin), { auth: false });
  route('POST', '/api/logout', (req) => { store.logout(req.token); return { ok: true }; });
  route('GET', '/api/me', (req) => store.publicUser(req.user));
  route('GET', '/api/status', (req) => app.status(req.user, deviceOf(req)), { auth: false });

  // ----- opérations (toutes les écritures) ; Idempotency-Key = identifiant unique d'opération -----
  route('POST', '/api/ops/:type', (req, p) => {
    const opId = req.headers['idempotency-key'] || req.body.opId;
    return store.execute(req.user, p.type, req.body.input || {}, { opId, deviceId: deviceOf(req) });
  });

  // ----- lectures -----
  const U = (req) => req.user;
  route('GET', '/api/products', (req) => core.listProducts(store, U(req), { q: req.query.q || '', categoryId: req.query.categoryId, lowOnly: req.query.low === '1' }));
  route('GET', '/api/products/:id', (req, p) => core.getProduct(store, U(req), p.id));
  route('GET', '/api/lookup', (req) => core.findByCode(store, U(req), req.query.code));
  route('GET', '/api/categories', () => store.db.prepare('SELECT * FROM categories ORDER BY name').all());
  route('GET', '/api/suppliers', () => store.db.prepare('SELECT * FROM suppliers ORDER BY name').all());
  route('GET', '/api/movements', (req) => { core.assertCan(U(req), 'stock.read'); return core.listMovements(store, U(req), { productId: req.query.productId, type: req.query.type, from: req.query.from, to: req.query.to }); });
  route('GET', '/api/reorder', (req) => core.reorderList(store, U(req)));
  route('GET', '/api/sales', (req) => core.listSales(store, U(req), { from: req.query.from, to: req.query.to, status: req.query.status }));
  route('GET', '/api/sales/:id', (req, p) => core.getSale(store, U(req), decodeURIComponent(p.id)));
  route('GET', '/api/returns/:id', (req, p) => core.getReturn(store, U(req), decodeURIComponent(p.id)));
  route('GET', '/api/cash/current', (req) => core.currentCashSession(store, deviceOf(req)));
  route('GET', '/api/cash/sessions', (req) => { core.assertCan(U(req), 'cash.any_session'); return core.listCashSessions(store); });
  route('GET', '/api/cash/:id', (req, p) => core.getCashSession(store, p.id));
  route('GET', '/api/discrepancies', (req) => { core.assertCan(U(req), 'count.resolve'); return core.listDiscrepancies(store, U(req), { includeResolved: req.query.all === '1' }); });
  route('GET', '/api/audit', (req) => { core.assertCan(U(req), 'audit.read'); return core.auditLog(store); });
  route('GET', '/api/dashboard', (req) => { core.assertCan(U(req), 'report.basic'); return core.dashboard(store, U(req), { from: req.query.from, to: req.query.to }); });
  route('GET', '/api/snapshot', (req) => core.stockSnapshot(store, U(req)));
  route('GET', '/api/users', (req) => { core.assertCan(U(req), 'user.write'); return store.db.prepare('SELECT id, username, display_name, role, active, created_at FROM users ORDER BY role, username').all(); });
  route('GET', '/api/settings', () => ({ ...store.settings(), rate: store.currentRate() }));

  // ----- reçus -----
  const saleLines = (req, id) => core.receiptLines(store.settings(), core.getSale(store, U(req), decodeURIComponent(id)));
  const retLines = (req, id) => core.returnReceiptLines(store.settings(), core.getReturn(store, U(req), decodeURIComponent(id)));
  route('GET', '/api/sales/:id/receipt.txt', (req, p) => ({ __raw: saleLines(req, p.id).join('\n'), type: 'text/plain; charset=utf-8' }));
  route('GET', '/api/sales/:id/receipt.pdf', async (req, p) => ({ __raw: await receiptPdf(saleLines(req, p.id)), type: 'application/pdf', filename: `recu-${p.id}.pdf` }));
  route('GET', '/api/returns/:id/receipt.pdf', async (req, p) => ({ __raw: await receiptPdf(retLines(req, p.id)), type: 'application/pdf', filename: `retour-${p.id}.pdf` }));
  route('GET', '/api/returns/:id/receipt.txt', (req, p) => ({ __raw: retLines(req, p.id).join('\n'), type: 'text/plain; charset=utf-8' }));

  // ----- CSV -----
  route('GET', '/api/import/template', () => ({ __raw: '﻿' + core.CSV_TEMPLATE, type: 'text/csv; charset=utf-8', filename: 'modele-import-stock-lakay.csv' }), { auth: false });
  route('POST', '/api/import/preview', (req) => { core.assertCan(U(req), 'stock.import'); return core.previewImport(store, req.body.csv || ''); });
  route('POST', '/api/import/rejected-report', (req) => ({ __raw: '﻿' + core.rejectedReportCsv(req.body.rejected || []), type: 'text/csv; charset=utf-8', filename: 'lignes-rejetees.csv' }));
  route('GET', '/api/export/products.csv', (req) => { core.assertCan(U(req), 'stock.export'); return { __raw: core.exportProductsCsv(store, U(req)), type: 'text/csv; charset=utf-8', filename: 'articles.csv' }; });
  route('GET', '/api/export/movements.csv', (req) => { core.assertCan(U(req), 'stock.export'); return { __raw: core.exportMovementsCsv(store, U(req), req.query), type: 'text/csv; charset=utf-8', filename: 'mouvements.csv' }; });

  // ----- sauvegarde / restauration -----
  route('POST', '/api/backup', (req) => { const r = core.createBackup(store, U(req), { passphrase: req.body.passphrase, dir: app.backupDir }); return { file: path.basename(r.file), manifest: r.manifest }; });
  route('GET', '/api/backups', (req) => {
    core.assertCan(U(req), 'backup.create');
    if (!fs.existsSync(app.backupDir)) return [];
    return fs.readdirSync(app.backupDir).filter((f) => f.endsWith('.slbk')).sort().reverse().map((f) => ({ file: f, bytes: fs.statSync(path.join(app.backupDir, f)).size }));
  });
  route('POST', '/api/restore', (req) => {
    const file = path.join(app.backupDir, path.basename(String(req.body.file || '')));
    const r = core.restoreBackup(store, U(req), { file, passphrase: req.body.passphrase });
    return { verified: r.verified, integrity: r.integrity, manifest: r.manifest, restored: r.restored };
  });

  // ----- synchronisation -----
  route('POST', '/api/sync/now', async () => app.syncNow());
  route('POST', '/sync/push', (req) => { app.assertSyncKey(req); return core.hubReceive(store, req.body.ops || []); }, { auth: false });
  route('GET', '/sync/pull', (req) => { app.assertSyncKey(req); return core.hubSince(store, req.query.since, String(req.query.device || '')); }, { auth: false });

  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Idempotency-Key, X-Device-Id, X-Sync-Key');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    if (req.method === 'OPTIONS') return send(res, 204, '');
    const url = new URL(req.url, 'http://local');
    try {
      if (!url.pathname.startsWith('/api/') && !url.pathname.startsWith('/sync/')) return serveStatic(app.webDir, url.pathname, res, send);
      const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
      if (!r) return send(res, 404, { error: 'NOT_FOUND', message: 'Route inconnue' });
      const m = url.pathname.match(r.re);
      const params = Object.fromEntries(r.keys.map((k, i) => [k, m[i + 1]]));
      req.query = Object.fromEntries(url.searchParams);
      req.body = req.method === 'POST' ? await readJson(req) : {};
      req.token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '') || req.query.token;
      req.user = store.userFromToken(req.token);
      if (r.auth && !req.user) return send(res, 401, { error: 'UNAUTHENTICATED', message: 'Session expirée, reconnectez-vous' });
      const out = await r.handler(req, params);
      if (out && out.__raw !== undefined) {
        return send(res, 200, out.__raw, out.type, out.filename ? { 'Content-Disposition': `inline; filename="${out.filename}"` } : {});
      }
      send(res, 200, out ?? null);
    } catch (e) {
      if (e instanceof core.BusinessError) return send(res, e.status, { error: e.code, message: e.message, details: e.details });
      console.error(e);
      send(res, 500, { error: 'INTERNAL', message: 'Erreur interne' });
    }
  });
  return server;
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 20e6) { reject(new core.BusinessError('VALIDATION', 'Requête trop volumineuse')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}); } catch { reject(new core.BusinessError('VALIDATION', 'JSON invalide')); } });
    req.on('error', reject);
  });
}

function serveStatic(dir, pathname, res, send) {
  if (!dir || !fs.existsSync(dir)) return send(res, 200, '<h1>Stock Lakay</h1><p>Interface non compilée : lancez <code>npm run build:web</code>.</p>', 'text/html; charset=utf-8');
  const safe = path.normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, '');
  let file = path.join(dir, safe);
  if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dir, 'index.html');
  send(res, 200, fs.readFileSync(file), MIME[path.extname(file)] || 'application/octet-stream');
}
