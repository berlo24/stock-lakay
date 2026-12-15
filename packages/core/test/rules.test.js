// Règles métier complémentaires.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeNetwork, login, qty } from './helpers.js';
import {
  toMinor, toHtgMinor, computeTax, formatMoney, previewImport, CSV_TEMPLATE, listProducts, getProduct, dashboard, demoProductId,
  exportMovementsCsv, exportProductsCsv, receiptLines, getSale, reorderList, can, auditLog,
} from '../src/index.js';

test('calcul décimal exact', () => {
  assert.equal(toMinor('0.1') + toMinor('0.2'), toMinor('0.3'));
  assert.equal(toMinor('1 500,50'), 150050);
  assert.throws(() => toMinor('1.001'));
  assert.equal(toHtgMinor(1999, 'USD', '132.4567'), 264781); // 19,99 USD x 132,4567 = 2 647,809... -> 2 647,81
  assert.deepEqual(computeTax(110000, '10', true), { tax: 10000, net: 100000, total: 110000 });
  assert.deepEqual(computeTax(100000, '10', false), { tax: 10000, net: 100000, total: 110000 });
  assert.equal(formatMoney(1234567, 'HTG'), '12 345,67 HTG');
});

test('vente bloquée si le stock deviendrait négatif', () => {
  const { register: s } = makeNetwork();
  const c = login(s, 'caissier');
  s.execute(c, 'cash.open', { opening: { HTG: '0' } });
  const pb = demoProductId('pb-10k'); // stock 2
  assert.throws(() => s.execute(c, 'sale.create', { lines: [{ productId: pb, qty: 3 }], payments: [{ method: 'cash', amount: '9000' }] }), (e) => e.code === 'NEGATIVE_STOCK');
  assert.throws(() => s.execute(c, 'sale.create', { lines: [{ productId: pb, qty: 2 }, { productId: pb, qty: 1 }], payments: [{ method: 'cash', amount: '9000' }] }), (e) => e.code === 'NEGATIVE_STOCK');
  assert.equal(qty(s, pb), 2);
  assert.equal(s.db.prepare('SELECT COUNT(*) n FROM sales').get().n, 0, 'transaction annulée en entier');
  const m = login(s, 'responsable');
  assert.throws(() => s.execute(m, 'stock.adjust', { productId: pb, type: 'loss', qty: 5, reason: 'Test perte' }), (e) => e.code === 'NEGATIVE_STOCK');
});

test('remise autorisée : limite caissier, approbation du responsable', () => {
  const { register: s } = makeNetwork();
  const c = login(s, 'caissier');
  s.execute(c, 'cash.open', { opening: { HTG: '0' } });
  const chg = demoProductId('chg-20'); // 1 100 HTG
  const ok = s.execute(c, 'sale.create', { lines: [{ productId: chg, qty: 1, discount: '55' }], payments: [{ method: 'cash', amount: '1045' }] });
  assert.equal(ok.totalMinor, 104500); // 5 % : permis au caissier
  assert.throws(() => s.execute(c, 'sale.create', { lines: [{ productId: chg, qty: 1, discountPct: '10' }], payments: [{ method: 'cash', amount: '990' }] }), (e) => e.code === 'DISCOUNT_APPROVAL');
  assert.throws(() => s.execute(c, 'sale.create', { lines: [{ productId: chg, qty: 1, discountPct: '10' }], approver: { username: 'responsable', pin: '9999' }, payments: [{ method: 'cash', amount: '990' }] }), (e) => e.code === 'FORBIDDEN');
  const r = s.execute(c, 'sale.create', { lines: [{ productId: chg, qty: 1, discountPct: '10' }], approver: { username: 'responsable', pin: '2222' }, payments: [{ method: 'cash', amount: '990' }] });
  assert.equal(r.totalMinor, 99000);
  assert.ok(auditLog(s).some((a) => a.action === 'sale.discount_approved'));
});

test('paiement MonCash non confirmé : vente en attente, stock inchangé jusqu’à confirmation', () => {
  const { register: s } = makeNetwork();
  const c = login(s, 'caissier');
  s.execute(c, 'cash.open', { opening: { HTG: '0' } });
  const ecout = demoProductId('ecout');
  const before = qty(s, ecout);
  const sale = s.execute(c, 'sale.create', { lines: [{ productId: ecout, qty: 1 }], payments: [{ method: 'moncash', amount: '600' }] });
  assert.equal(sale.status, 'pending');
  assert.equal(qty(s, ecout), before);
  const done = s.execute(c, 'sale.confirmPayment', { saleId: sale.id, reference: 'MC-123456' });
  assert.equal(done.status, 'completed');
  assert.equal(qty(s, ecout), before - 1);
  const sale2 = s.execute(c, 'sale.create', { lines: [{ productId: ecout, qty: 1 }], payments: [{ method: 'natcash', amount: '600' }] });
  s.execute(c, 'sale.cancelPending', { saleId: sale2.id });
  assert.equal(qty(s, ecout), before - 1);
});

test('droits contrôlés dans la logique métier', () => {
  const { register: s } = makeNetwork();
  const c = login(s, 'caissier'), m = login(s, 'responsable'), o = login(s, 'proprietaire');
  assert.throws(() => s.execute(c, 'stock.receive', { lines: [{ productId: demoProductId('sim'), qty: 1 }] }), (e) => e.code === 'FORBIDDEN');
  assert.throws(() => s.execute(c, 'stock.adjust', { productId: demoProductId('sim'), type: 'loss', qty: 1, reason: 'xx' }), (e) => e.code === 'FORBIDDEN');
  assert.throws(() => s.execute(m, 'user.create', { username: 'pirate', role: 'owner', pin: '1234' }), (e) => e.code === 'FORBIDDEN');
  assert.throws(() => s.execute(m, 'settings.update', { values: { storeName: 'X' } }), (e) => e.code === 'FORBIDDEN');
  assert.equal(listProducts(s, c)[0].cost_minor, undefined, 'coûts masqués au caissier');
  assert.ok(listProducts(s, o)[0].cost_minor !== undefined);
  assert.equal(dashboard(s, m).grossMarginMinor, undefined, 'marge réservée au propriétaire');
  assert.ok(!can(m, 'backup.restore'));
  // le responsable ne peut pas modifier le coût
  const pid = demoProductId('sim');
  s.execute(m, 'product.upsert', { id: pid, cost: '1', price: '175' });
  assert.equal(getProduct(s, o, pid).cost_minor, 5000);
  assert.equal(getProduct(s, o, pid).price_minor, 17500);
});

test('import CSV : aperçu, rejets, stock initial comme mouvement', () => {
  const { register: s } = makeNetwork({ seed: true });
  const o = login(s, 'proprietaire');
  const csv = CSV_TEMPLATE
    + 'Sans prix;Accessoires;ACC-X;;;;;unité;;;non;3;;;;;\n'
    + 'Câble en double;Accessoires;ACC-CBL-C1;;;100;300;unité;;;non;1;;;;;\n'
    + 'Tel sans IMEI;Téléphones;LK-ERR;;;100;300;unité;;;oui;2;359990000009999;;;;\n';
  const p = previewImport(s, csv);
  // les deux lignes du modèle existent déjà dans les données de démo + 3 lignes invalides
  assert.equal(p.valid.length, 0);
  assert.equal(p.rejected.length, 5);
  assert.ok(p.rejected.some((r) => r.errors.some((e) => /SKU déjà existant/.test(e))));
  assert.ok(p.rejected.some((r) => r.errors.some((e) => /Prix invalide/.test(e))));
  assert.ok(p.rejected.some((r) => r.errors.some((e) => /2 IMEI attendus, 1 fournis/.test(e))));
  const csv2 = 'nom;sku;prix;cout;stock_initial;serialise;imei;categorie\nTéléphone Lakay Mini;LK-MINI;5000;3500;2;oui;359998000000001|359998000000002;Téléphones\nSac de transport;ACC-SAC;250;90;10;non;;Accessoires\nLigne cassée;;abc;;-1;;;\n';
  const p2 = previewImport(s, csv2);
  assert.equal(p2.valid.length, 2);
  assert.equal(p2.rejected.length, 1);
  assert.ok(p2.rejected[0].errors.length >= 2);
  const r = s.execute(o, 'stock.import', { rows: p2.valid, fileName: 'demo.csv' });
  assert.equal(r.initialUnits, 12);
  const mini = s.db.prepare("SELECT id FROM products WHERE sku='LK-MINI'").get().id;
  assert.equal(qty(s, mini), 2);
  assert.equal(s.db.prepare("SELECT type FROM stock_movements WHERE product_id=?").get(mini).type, 'initial');
  assert.equal(s.db.prepare("SELECT COUNT(*) n FROM serials WHERE product_id=? AND status='in_stock'").get(mini).n, 2);
  assert.match(exportMovementsCsv(s, o), /initial;Téléphone Lakay Mini;LK-MINI;2;/);
  assert.match(exportProductsCsv(s, login(s, 'caissier')), /^﻿nom;categorie;sku;code_barres;fournisseur;prix/);
});

test('reçu 80 mm avec paramètres de taxe, tableau de bord avec coût historique', () => {
  const { register: s } = makeNetwork();
  const c = login(s, 'caissier'), o = login(s, 'proprietaire'), m = login(s, 'responsable');
  s.execute(c, 'cash.open', { opening: { HTG: '0' } });
  const a5 = demoProductId('a5-64-nr');
  const sale = s.execute(c, 'sale.create', { lines: [{ productId: a5, qty: 1, serials: ['359990000001001'] }], payments: [{ method: 'cash', amount: '13500' }] });
  // le coût change après la vente : la marge historique ne bouge pas
  s.execute(m, 'stock.receive', { lines: [{ productId: a5, qty: 1, unitCost: '20000', serials: ['359990000001999'] }] });
  const lines = receiptLines(s.settings(), getSale(s, c, sale.id));
  assert.ok(lines.every((l) => l.length <= 42));
  assert.ok(lines.some((l) => /TCA 10 % \(incluse\)/.test(l)));
  assert.ok(lines.some((l) => /IMEI\/SN : 359990000001001/.test(l)));
  const d = dashboard(s, o, { from: '2026-01-01' });
  assert.equal(d.transactions, 1);
  assert.equal(d.netSalesMinor, 1350000);
  assert.equal(d.netRevenueExTaxMinor, 1227273);
  assert.equal(d.costOfGoodsMinor, 950000);
  assert.equal(d.grossMarginMinor, 277273);
  assert.ok(reorderList(s, o).some((r) => r.sku === 'ACC-PB-10K'));
});
