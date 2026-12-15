// Test de bout en bout via HTTP : hub + caisse réelle, coupure réseau, téléphone, reçu PDF.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { demoProductId } from '@stock-lakay/core';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sl-http-'));

async function api(base, method, p, { token, body, headers = {} } = {}) {
  const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const type = r.headers.get('content-type') || '';
  return { status: r.status, data: type.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()), type };
}

test('parcours HTTP : réception → vente hors ligne → resynchronisation → comptage mobile → clôture', async () => {
  const hub = createApp({ mode: 'hub', dataDir: tmp(), deviceId: 'hub', deviceCode: 'HUB', seed: true, syncKey: 'k' });
  const hubPort = await hub.listen(0, '127.0.0.1');
  const hubUrl = `http://127.0.0.1:${hubPort}`;
  const reg = createApp({ mode: 'register', dataDir: tmp(), deviceId: 'caisse-principale', deviceCode: 'C1', seed: true, hubUrl, syncKey: 'k' });
  const regUrl = `http://127.0.0.1:${await reg.listen(0, '127.0.0.1')}`;
  try {
    assert.ok(!(await reg.syncNow()).error);
    const st = await api(regUrl, 'GET', '/api/status');
    assert.equal(st.data.online, true);
    assert.equal(st.data.pendingOps, 0);

    const bad = await api(regUrl, 'POST', '/api/login', { body: { username: 'caissier', pin: '0000' } });
    assert.equal(bad.status, 401);
    const mgr = (await api(regUrl, 'POST', '/api/login', { body: { username: 'responsable', pin: '2222' } })).data.token;
    const cas = (await api(regUrl, 'POST', '/api/login', { body: { username: 'caissier', pin: '3333' } })).data.token;

    // réception en caisse
    const sac = demoProductId('chg-20');
    const rec = await api(regUrl, 'POST', '/api/ops/stock.receive', { token: mgr, body: { input: { reference: 'BL-HTTP', lines: [{ productId: sac, qty: 10, unitCost: '450' }] } } });
    assert.equal(rec.status, 200);
    // un caissier ne peut pas recevoir
    const forb = await api(regUrl, 'POST', '/api/ops/stock.receive', { token: cas, body: { input: { lines: [{ productId: sac, qty: 1 }] } } });
    assert.equal(forb.status, 403);

    // coupure : la caisse principale vend quand même
    reg.hubUrl = 'http://127.0.0.1:1';
    await reg.syncNow();
    assert.equal((await api(regUrl, 'GET', '/api/status')).data.online, false);
    await api(regUrl, 'POST', '/api/ops/cash.open', { token: cas, body: { input: { opening: { HTG: '2000', USD: '0' } } } });
    const key = 'b0b0b0b0-0000-4000-8000-000000000001';
    const sale = await api(regUrl, 'POST', '/api/ops/sale.create', { token: cas, headers: { 'Idempotency-Key': key }, body: { input: { lines: [{ productId: sac, qty: 2 }], payments: [{ method: 'cash', currency: 'HTG', amount: '2500' }] } } });
    assert.equal(sale.status, 200, JSON.stringify(sale.data));
    // double clic / nouvelle tentative : même vente
    const again = await api(regUrl, 'POST', '/api/ops/sale.create', { token: cas, headers: { 'Idempotency-Key': key }, body: { input: { lines: [{ productId: sac, qty: 2 }], payments: [{ method: 'cash', currency: 'HTG', amount: '2500' }] } } });
    assert.equal(again.data.duplicate, true);
    assert.equal(again.data.id, sale.data.id);
    const pending = (await api(regUrl, 'GET', '/api/status')).data.pendingOps;
    assert.ok(pending >= 3);

    // reçu PDF et texte
    const pdf = await api(regUrl, 'GET', `/api/sales/${sale.data.id}/receipt.pdf`, { token: cas });
    assert.equal(pdf.type, 'application/pdf');
    assert.equal(pdf.data.subarray(0, 4).toString(), '%PDF');
    const txt = await api(regUrl, 'GET', `/api/sales/${sale.data.id}/receipt.txt`, { token: cas });
    assert.match(txt.data.toString(), /Monnaie rendue \(HTG\)\s+300,00 HTG/);

    // retour du réseau
    reg.hubUrl = hubUrl;
    const rep = await reg.syncNow();
    assert.ok(rep.pushed >= 3, JSON.stringify(rep));
    assert.equal((await api(regUrl, 'GET', '/api/status')).data.pendingOps, 0);
    const hubMgr = (await api(hubUrl, 'POST', '/api/login', { body: { username: 'responsable', pin: '2222' } })).data.token;
    const p = await api(hubUrl, 'GET', `/api/products/${sac}`, { token: hubMgr });
    assert.equal(p.data.qty, 12 + 10 - 2);
    assert.equal(p.data.movements.filter((m) => m.type === 'sale').length, 1);

    // téléphone Android : comptage hors ligne envoyé plus tard (deux fois)
    const mob = (await api(hubUrl, 'POST', '/api/login', { body: { username: 'caissier2', pin: '4444' } })).data.token;
    const countKey = 'c0c0c0c0-0000-4000-8000-000000000002';
    for (let i = 0; i < 2; i++) {
      const c = await api(hubUrl, 'POST', '/api/ops/count.record', { token: mob, headers: { 'Idempotency-Key': countKey, 'X-Device-Id': 'mobile-1' }, body: { input: { productId: sac, countedQty: 19, snapshotQty: 20 } } });
      assert.equal(c.status, 200);
    }
    const disc = await api(hubUrl, 'GET', '/api/discrepancies', { token: hubMgr });
    assert.equal(disc.data.counts.length, 1);
    assert.equal(disc.data.counts[0].difference, -1);
    assert.equal((await api(hubUrl, 'GET', '/api/discrepancies', { token: mob })).status, 403);

    // clôture de caisse
    const cur = (await api(regUrl, 'GET', '/api/cash/current', { token: cas })).data;
    assert.equal(cur.expected.HTG, 200000 + 250000 - 30000);
    const close = await api(regUrl, 'POST', '/api/ops/cash.close', { token: cas, body: { input: { sessionId: cur.session.id, counted: { HTG: '4200', USD: '0' } } } });
    assert.deepEqual(close.data.diff, { HTG: 0, USD: 0 });

    // export CSV et import (aperçu)
    const csv = await api(regUrl, 'GET', '/api/export/movements.csv', { token: mgr });
    assert.match(csv.data.toString(), /receipt;Chargeur rapide 20 W/);
    const prev = await api(regUrl, 'POST', '/api/import/preview', { token: mgr, body: { csv: 'nom;sku;prix\nObjet;NEW-1;100\n;;\n' } });
    assert.equal(prev.data.valid.length, 1);
  } finally {
    await reg.close();
    await hub.close();
  }
});
