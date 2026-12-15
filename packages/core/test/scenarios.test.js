// Les 8 scénarios minimum exigés par le cahier des charges.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeNetwork, login, qty, movementsFor, tmpDir, makeClock } from './helpers.js';
import { Store, seedDemo, syncOnce, hubReceive, demoProductId, listDiscrepancies, createBackup, restoreBackup, fingerprint, currentCashSession, uuid } from '../src/index.js';

const newPhone = (store, owner, sku = 'LK-Z3-128-VR') => store.execute(owner, 'product.upsert', {
  name: 'Téléphone Lakay Z3 128 Go Vert', sku, groupName: 'Lakay Z3', price: '18000', cost: '12500', minStock: 2, serialized: true,
  attributes: { modele: 'Z3', couleur: 'Vert', capacite: '128 Go' },
}).id;
const imeis = (base, n) => Array.from({ length: n }, (_, i) => String(base + i));
const openCash = (store, user, opening = { HTG: '5000', USD: '20' }) => store.execute(user, 'cash.open', { opening });

test('1. Réception de 10 téléphones, vente de 2, stock final de 8', () => {
  const { register: s } = makeNetwork();
  const owner = login(s, 'proprietaire'), mgr = login(s, 'responsable'), cashier = login(s, 'caissier');
  const pid = newPhone(s, owner);
  const list = imeis(359991000000000, 10);
  s.execute(mgr, 'stock.receive', { reference: 'BL-TEST-10', lines: [{ productId: pid, qty: 10, unitCost: '12500', serials: list }] });
  assert.equal(qty(s, pid), 10);
  openCash(s, cashier);
  const sale = s.execute(cashier, 'sale.create', { lines: [{ productId: pid, qty: 2, serials: list.slice(0, 2) }], payments: [{ method: 'cash', currency: 'HTG', amount: '36000' }] });
  assert.equal(sale.status, 'completed');
  assert.equal(qty(s, pid), 8);
  const types = s.db.prepare('SELECT type, qty FROM stock_movements WHERE product_id=? ORDER BY rowid').all(pid);
  assert.deepEqual(types, [{ type: 'receipt', qty: 10 }, { type: 'sale', qty: -2 }]);
  assert.equal(s.db.prepare("SELECT COUNT(*) n FROM serials WHERE product_id=? AND status='in_stock'").get(pid).n, 8);
  assert.equal(s.db.prepare("SELECT COUNT(*) n FROM serials WHERE product_id=? AND status='sold'").get(pid).n, 2);
});

test('2. Vente hors ligne, redémarrage, puis synchronisation sans doublon', async () => {
  const net = makeNetwork();
  await syncOnce(net.register, net.transport); // état initial aligné
  const cable = demoProductId('cbl-c');
  const hubBefore = qty(net.hub, cable);
  net.online = false;
  let s = net.register;
  const cashier = login(s, 'caissier');
  openCash(s, cashier);
  const sale = s.execute(cashier, 'sale.create', { lines: [{ productId: cable, qty: 3 }], payments: [{ method: 'cash', currency: 'HTG', amount: '1500' }] });
  assert.equal(sale.status, 'completed');
  assert.equal(sale.changeAmountMinor, 30000);
  const pending = s.pendingCount();
  assert.ok(pending >= 2, 'ouverture de caisse + vente en attente');
  await assert.rejects(syncOnce(s, net.transport), /réseau indisponible/);

  s = net.restartRegister(); // fermeture / redémarrage de l'application
  assert.equal(s.pendingCount(), pending, 'les opérations en attente survivent au redémarrage');
  assert.equal(qty(s, cable), hubBefore - 3);
  assert.ok(s.db.prepare('SELECT 1 FROM sales WHERE id=?').get(sale.id));

  net.online = true;
  const r1 = await syncOnce(s, net.transport);
  assert.equal(s.pendingCount(), 0);
  assert.equal(net.hub.db.prepare('SELECT COUNT(*) n FROM sales WHERE id=?').get(sale.id).n, 1);
  assert.equal(qty(net.hub, cable), hubBefore - 3);
  const r2 = await syncOnce(s, net.transport);
  assert.equal(r2.pushed, 0);
  assert.equal(qty(net.hub, cable), hubBefore - 3, 'aucun doublon après une seconde synchronisation');
  assert.equal(movementsFor(net.hub, sale.opId).length, 1);
  assert.ok(r1.pushed >= 2);
});

test("2b. Hors ligne, une caisse secondaire ne peut pas encaisser", () => {
  const clock = makeClock();
  const s = new Store({ path: ':memory:', deviceId: 'caisse-2', mode: 'register', clock, isOnline: () => false });
  seedDemo(s);
  const cashier = login(s, 'caissier');
  openCash(s, cashier);
  assert.throws(() => s.execute(cashier, 'sale.create', { lines: [{ productId: demoProductId('cbl-c'), qty: 1 }], payments: [{ method: 'cash', amount: '400' }] }), (e) => e.code === 'OFFLINE_NOT_ALLOWED');
});

test('3. Vente déjà enregistrée envoyée deux fois au serveur : un seul mouvement', async () => {
  const net = makeNetwork();
  await syncOnce(net.register, net.transport);
  const s = net.register;
  const cashier = login(s, 'caissier');
  const chg = demoProductId('chg-20');
  const before = qty(net.hub, chg);
  openCash(s, cashier);
  const sale = s.execute(cashier, 'sale.create', { lines: [{ productId: chg, qty: 1 }], payments: [{ method: 'cash', amount: '1100' }] });
  net.dropAcks = true; // le hub applique mais la réponse est perdue
  await assert.rejects(syncOnce(s, net.transport), /connexion coupée/);
  assert.ok(s.pendingCount() > 0, 'la caisse considère encore la vente comme non envoyée');
  const r = await syncOnce(s, net.transport); // nouvelle tentative avec les mêmes identifiants
  assert.ok(r.duplicates >= 1);
  assert.equal(movementsFor(net.hub, sale.opId).length, 1);
  assert.equal(qty(net.hub, chg), before - 1);
  // envoi brut d'une troisième copie
  const op = s.db.prepare('SELECT * FROM ops WHERE id=?').get(sale.opId);
  const res = hubReceive(net.hub, [{ ...op, payload: JSON.parse(op.payload) }]);
  assert.equal(res[0].status, 'duplicate');
  assert.equal(net.hub.db.prepare("SELECT COUNT(*) n FROM payments WHERE sale_id=? AND direction='in'").get(sale.id).n, 1);
  assert.equal(qty(net.hub, chg), before - 1);
});

test('4. Tentative de vendre un IMEI déjà vendu : vente bloquée', async () => {
  const net = makeNetwork();
  const s = net.register;
  const cashier = login(s, 'caissier');
  const x9 = demoProductId('x9-256-or');
  openCash(s, cashier);
  const imei = '359990000003000';
  s.execute(cashier, 'sale.create', { lines: [{ productId: x9, qty: 1, serials: [imei] }], payments: [{ method: 'cash', amount: '39500' }] });
  const salesBefore = s.db.prepare('SELECT COUNT(*) n FROM sales').get().n;
  const stockBefore = qty(s, x9);
  assert.throws(() => s.execute(cashier, 'sale.create', { lines: [{ productId: x9, qty: 1, serials: [imei] }], payments: [{ method: 'cash', amount: '39500' }] }),
    (e) => e.code === 'SERIAL_UNAVAILABLE' && /déjà vendu/.test(e.message));
  assert.throws(() => s.execute(cashier, 'sale.create', { lines: [{ productId: x9, qty: 1 }], payments: [{ method: 'cash', amount: '39500' }] }), (e) => e.code === 'SERIAL_REQUIRED');
  assert.equal(s.db.prepare('SELECT COUNT(*) n FROM sales').get().n, salesBefore);
  assert.equal(qty(s, x9), stockBefore);

  // Conflit inter-appareils : même IMEI vendu en ligne sur mobile et hors ligne en caisse -> écart signalé, rien n'est perdu.
  await syncOnce(s, net.transport);
  const hub = net.hub;
  const mob = login(hub, 'caissier2');
  hub.execute(mob, 'cash.open', { opening: { HTG: '0' } }, { deviceId: 'mobile-1' });
  hub.execute(mob, 'sale.create', { lines: [{ productId: x9, qty: 1, serials: ['359990000003001'] }], payments: [{ method: 'moncash', amount: '39500', confirmed: true, reference: 'MC-DEMO-1' }] }, { deviceId: 'mobile-1' });
  net.online = false;
  s.execute(cashier, 'sale.create', { lines: [{ productId: x9, qty: 1, serials: ['359990000003001'] }], payments: [{ method: 'cash', amount: '39500' }] });
  net.online = true;
  await syncOnce(s, net.transport);
  const d = listDiscrepancies(hub, login(hub, 'responsable')).others;
  assert.ok(d.some((x) => x.type === 'serial_conflict' && x.detail.serial === '359990000003001'));
  assert.ok(d.some((x) => x.type === 'negative_stock'));
});

test("5. Retour d'une unité revendable : remboursement et stock correctement mis à jour", () => {
  const { register: s } = makeNetwork();
  const cashier = login(s, 'caissier'), mgr = login(s, 'responsable');
  const cable = demoProductId('cbl-c');
  const start = qty(s, cable);
  openCash(s, cashier);
  const sale = s.execute(cashier, 'sale.create', { lines: [{ productId: cable, qty: 2 }], payments: [{ method: 'cash', amount: '800' }] });
  assert.equal(qty(s, cable), start - 2);
  const line = s.db.prepare('SELECT * FROM sale_lines WHERE sale_id=?').get(sale.id);
  // un caissier a besoin de l'autorisation d'un responsable
  assert.throws(() => s.execute(cashier, 'return.create', { receiptNo: sale.receiptNo, lines: [{ saleLineId: line.id, qty: 1, resellable: true }] }), (e) => e.code === 'RETURN_APPROVAL');
  const ret = s.execute(cashier, 'return.create', { receiptNo: sale.receiptNo, approver: { username: 'responsable', pin: '2222' }, reason: 'Client a changé d’avis', lines: [{ saleLineId: line.id, qty: 1, resellable: true }] });
  assert.equal(ret.refundHtgMinor, 40000);
  assert.equal(qty(s, cable), start - 1);
  const cash = currentCashSession(s, 'caisse-principale');
  assert.equal(cash.expected.HTG, 500000 + 80000 - 40000);
  // retour non revendable : remboursé mais pas remis en stock
  s.execute(mgr, 'return.create', { saleId: sale.id, lines: [{ saleLineId: line.id, qty: 1, resellable: false }] });
  assert.equal(qty(s, cable), start - 1);
  // impossible de rembourser plus que la quantité vendue
  assert.throws(() => s.execute(mgr, 'return.create', { saleId: sale.id, lines: [{ saleLineId: line.id, qty: 1, resellable: true }] }), (e) => e.code === 'RETURN_EXCEEDS');
  // téléphone sérialisé : l'IMEI redevient disponible
  const a5 = demoProductId('a5-64-nr');
  const ps = s.execute(cashier, 'sale.create', { lines: [{ productId: a5, qty: 1, serials: ['359990000001000'] }], payments: [{ method: 'cash', amount: '13500' }] });
  const pl = s.db.prepare('SELECT * FROM sale_lines WHERE sale_id=?').get(ps.id);
  s.execute(mgr, 'return.create', { saleId: ps.id, lines: [{ saleLineId: pl.id, qty: 1, resellable: true, serials: ['359990000001000'] }] });
  assert.equal(s.db.prepare("SELECT status FROM serials WHERE serial='359990000001000'").get().status, 'in_stock');
});

test('6. Paiement mixte HTG/USD et clôture avec écart par devise', () => {
  const { register: s } = makeNetwork();
  const cashier = login(s, 'caissier'), mgr = login(s, 'responsable');
  s.execute(mgr, 'rate.set', { rate: '132.50' });
  const x9 = demoProductId('x9-256-or');
  const session = openCash(s, cashier, { HTG: '5000', USD: '20' });
  // 39 500 HTG payés avec 200 USD (= 26 500 HTG) + 15 000 HTG -> monnaie 2 000 HTG
  const sale = s.execute(cashier, 'sale.create', {
    lines: [{ productId: x9, qty: 1, serials: ['359990000003000'] }],
    payments: [{ method: 'cash', currency: 'USD', amount: '200' }, { method: 'cash', currency: 'HTG', amount: '15000' }], changeCurrency: 'HTG',
  });
  assert.equal(sale.totalMinor, 3950000);
  assert.equal(sale.changeHtgMinor, 200000);
  assert.equal(sale.changeCurrency, 'HTG');
  const usd = s.db.prepare("SELECT * FROM payments WHERE sale_id=? AND currency='USD'").get(sale.id);
  assert.equal(usd.amount_minor, 20000);
  assert.equal(usd.rate, '132.5000');
  assert.equal(usd.amount_htg_minor, 2650000);
  // paiement carte confirmé : affiché séparément
  s.execute(cashier, 'sale.create', { lines: [{ productId: demoProductId('chg-20'), qty: 1 }], payments: [{ method: 'card', amount: '1100', confirmed: true, reference: 'TPE-0001' }] });
  // monnaie rendue en USD : 13,00 USD rendus sur 20 USD pour 900 HTG
  const s3 = s.execute(cashier, 'sale.create', { lines: [{ productId: demoProductId('cbl-c'), qty: 2 }, { productId: demoProductId('sim'), qty: 1 }], payments: [{ method: 'cash', currency: 'USD', amount: '20' }], changeCurrency: 'USD' });
  assert.equal(s3.totalMinor, 95000);
  assert.equal(s3.changeCurrency, 'USD');
  assert.equal(s3.changeAmountMinor, 1283); // (2650 - 950) / 132,5 = 12,83 USD arrondi à l'inférieur
  const close = s.execute(cashier, 'cash.close', { sessionId: session.id, counted: { HTG: '17900', USD: '227.17' } });
  assert.deepEqual(close.expected, { HTG: 500000 + 1500000 - 200000, USD: 2000 + 20000 + 2000 - 1283 });
  assert.deepEqual(close.diff, { HTG: -10000, USD: 0 });
  assert.equal(close.electronic['card:HTG'], 110000);
  const d = s.db.prepare("SELECT * FROM discrepancies WHERE type='cash_diff' AND ref_id=?").get(session.id);
  assert.ok(d, 'écart de caisse journalisé');
  assert.ok(s.db.prepare("SELECT 1 FROM audit_log WHERE action='cash.close'").get());
});

test('7. Comptage mobile hors ligne pendant une vente : écart visible et résolu sans perte d’historique', async () => {
  const net = makeNetwork();
  await syncOnce(net.register, net.transport);
  const hub = net.hub, s = net.register;
  const coque = demoProductId('coque-a5');
  assert.equal(qty(hub, coque), 20);
  // T1 : le téléphone (hors ligne) compte 19 coques ; son instantané indiquait 20
  const counter = login(hub, 'caissier2');
  const countedAt = net.clock();
  const countOpId = uuid();
  // T2 : pendant ce temps la caisse vend 2 coques et synchronise
  const cashier = login(s, 'caissier');
  openCash(s, cashier);
  const sale = s.execute(cashier, 'sale.create', { lines: [{ productId: coque, qty: 2 }], payments: [{ method: 'cash', amount: '900' }] });
  await syncOnce(s, net.transport);
  assert.equal(qty(hub, coque), 18);
  // T3 : le téléphone retrouve la connexion et envoie son comptage (deux fois, nouvelle tentative)
  const input = { productId: coque, countedQty: 19, snapshotQty: 20, snapshotAt: countedAt, countedAt };
  const r1 = hub.execute(counter, 'count.record', input, { opId: countOpId, deviceId: 'mobile-1' });
  const r2 = hub.execute(counter, 'count.record', input, { opId: countOpId, deviceId: 'mobile-1' });
  assert.equal(r2.duplicate, true);
  assert.equal(hub.db.prepare('SELECT COUNT(*) n FROM count_lines').get().n, 1);
  assert.equal(r1.systemQtyAtCount, 20);
  assert.equal(qty(hub, coque), 18, 'le comptage n’écrase jamais le stock');
  // le responsable voit l'écart et son historique
  const mgr = login(hub, 'responsable');
  const { counts } = listDiscrepancies(hub, mgr);
  assert.equal(counts.length, 1);
  const c = counts[0];
  assert.equal(c.difference, -1);
  assert.equal(c.currentQty, 18);
  assert.equal(c.proposedFinalQty, 17);
  assert.ok(c.movementsSinceCount.some((m) => m.type === 'sale' && m.ref_id === sale.id));
  // un caissier ne peut pas valider
  assert.throws(() => hub.execute(counter, 'count.resolve', { lineId: c.id, decision: 'accept' }), (e) => e.code === 'FORBIDDEN');
  hub.execute(mgr, 'count.resolve', { lineId: c.id, decision: 'accept', note: 'Une coque manquante confirmée' });
  assert.equal(qty(hub, coque), 17);
  const hist = hub.db.prepare('SELECT type, qty FROM stock_movements WHERE product_id=? ORDER BY created_at, rowid').all(coque);
  assert.deepEqual(hist.map((h) => h.type), ['receipt', 'sale', 'inventory']);
  const line = hub.db.prepare('SELECT * FROM count_lines WHERE id=?').get(c.id);
  assert.equal(line.status, 'resolved');
  assert.equal(line.counted_qty, 19);
  assert.equal(line.adjustment_qty, -1);
  // la caisse reçoit le comptage et sa résolution
  await syncOnce(s, net.transport);
  assert.equal(qty(s, coque), 17);
});

test('7b. Vente hors ligne antérieure au comptage, synchronisée après : pas de faux écart', async () => {
  const net = makeNetwork();
  await syncOnce(net.register, net.transport);
  const hub = net.hub, s = net.register;
  const verre = demoProductId('verre');
  net.online = false;
  const cashier = login(s, 'caissier');
  openCash(s, cashier);
  s.execute(cashier, 'sale.create', { lines: [{ productId: verre, qty: 3 }], payments: [{ method: 'cash', amount: '1050' }] });
  const counter = login(hub, 'responsable');
  const line = hub.execute(counter, 'count.record', { productId: verre, countedQty: 37 }, { deviceId: 'mobile-1' });
  assert.equal(line.status, 'pending'); // le hub ne connaît pas encore la vente
  net.online = true;
  await syncOnce(s, net.transport);
  const c = listDiscrepancies(hub, counter).counts[0];
  assert.equal(c.difference, 0, 'après synchronisation, le stock théorique au moment du comptage est 37');
  hub.execute(counter, 'count.resolve', { lineId: c.id, decision: 'accept' });
  assert.equal(qty(hub, verre), 37);
});

test('8. Restauration de la sauvegarde et contrôle des ventes et du stock restaurés', () => {
  const dir = tmpDir();
  const clock = makeClock();
  const dbPath = path.join(dir, 'caisse.db');
  const s = new Store({ path: dbPath, deviceId: 'caisse-principale', mode: 'register', clock, isOnline: () => false });
  seedDemo(s);
  const owner = login(s, 'proprietaire'), cashier = login(s, 'caissier');
  openCash(s, cashier);
  const cable = demoProductId('cbl-c');
  const sale = s.execute(cashier, 'sale.create', { lines: [{ productId: cable, qty: 4 }], payments: [{ method: 'cash', amount: '1600' }] });
  const snapshot = { fp: fingerprint(s.db), cable: qty(s, cable) };
  assert.throws(() => createBackup(s, cashier, { passphrase: 'phrase-secrete-demo', dir }), (e) => e.code === 'FORBIDDEN');
  const { file, manifest } = createBackup(s, owner, { passphrase: 'phrase-secrete-demo', dir: path.join(dir, 'sauvegardes') });
  assert.ok(!fs.readFileSync(file).includes(Buffer.from('Câble USB-C')), 'le contenu est chiffré');
  // activité après la sauvegarde (sera annulée par la restauration)
  s.execute(cashier, 'sale.create', { lines: [{ productId: cable, qty: 5 }], payments: [{ method: 'cash', amount: '2000' }] });
  assert.notEqual(qty(s, cable), snapshot.cable);
  assert.throws(() => restoreBackup(s, owner, { file, passphrase: 'mauvaise-phrase' }), /Phrase de passe incorrecte/);
  const tampered = path.join(dir, 'altere.slbk');
  const buf = fs.readFileSync(file); buf[buf.length - 10] ^= 0xff; fs.writeFileSync(tampered, buf);
  assert.throws(() => restoreBackup(s, owner, { file: tampered, passphrase: 'phrase-secrete-demo' }), /altérée/);
  const r = restoreBackup(s, owner, { file, passphrase: 'phrase-secrete-demo' });
  assert.equal(r.verified, true);
  assert.equal(r.integrity, 'ok');
  assert.deepEqual(r.restored, manifest.fingerprint);
  assert.deepEqual(fingerprint(s.db), { ...snapshot.fp, ops: snapshot.fp.ops });
  assert.equal(qty(s, cable), snapshot.cable);
  assert.ok(s.db.prepare('SELECT 1 FROM sales WHERE id=?').get(sale.id));
  assert.equal(s.db.prepare("SELECT COUNT(*) n FROM sales WHERE status='completed'").get().n, 1);
  // l'application continue de fonctionner après restauration
  const after = s.execute(login(s, 'caissier'), 'sale.create', { lines: [{ productId: cable, qty: 1 }], payments: [{ method: 'cash', amount: '400' }] });
  assert.equal(after.status, 'completed');
  s.close();
});
