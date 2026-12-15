// Données de démonstration 100 % fictives. Les identifiants d'opérations sont déterministes :
// semer la caisse et le hub puis synchroniser ne crée aucun doublon.
import { uuidFrom } from './ids.js';

export const SYSTEM_USER = { id: 'system', username: 'system', role: 'owner', active: 1 };
export const SEED_AT = '2026-12-01T12:00:00.000Z';

export const DEMO_ACCOUNTS = [
  { username: 'proprietaire', pin: '1111', role: 'owner', displayName: 'Marie Fictive (Propriétaire)' },
  { username: 'responsable', pin: '2222', role: 'manager', displayName: 'Jean Exemple (Responsable)' },
  { username: 'caissier', pin: '3333', role: 'cashier', displayName: 'Rose Démo (Caissière)' },
  { username: 'caissier2', pin: '4444', role: 'cashier', displayName: 'Paul Test (Caissier mobile)' },
];

const imeis = (base, n) => Array.from({ length: n }, (_, i) => String(base + i));

export function seedDemo(store, { withStock = true } = {}) {
  if (store.meta('seeded')) return { skipped: true };
  const ex = (key, type, input) => store.execute(SYSTEM_USER, type, input, { opId: uuidFrom(`seed:${key}`), at: SEED_AT, deviceId: 'seed' });
  for (const a of DEMO_ACCOUNTS) {
    if (!store.db.prepare('SELECT 1 FROM users WHERE username=?').get(a.username)) ex(`user:${a.username}`, 'user.create', { id: uuidFrom(`user:${a.username}`), ...a, pinHash: undefined });
  }
  ex('rate', 'rate.set', { id: uuidFrom('rate:1'), rate: '132.50' });
  const cat = (n) => uuidFrom(`cat:${n}`);
  for (const [n, opts] of [['Téléphones', { serialized: true, attributes: ['modele', 'couleur', 'capacite'] }], ['Accessoires', {}], ['Pièces et réparations', {}], ['Recharges et SIM', {}]]) {
    ex(`cat:${n}`, 'category.upsert', { id: cat(n), name: n, options: opts });
  }
  const sup = (n) => uuidFrom(`sup:${n}`);
  for (const n of ['Distribution Fictive SA', 'Import Imaginaire', 'Grossiste Exemple']) ex(`sup:${n}`, 'supplier.upsert', { id: sup(n), name: n, phone: '+509 0000-0001' });

  const P = [
    // Téléphones (marque fictive « Lakay »), variantes modèle / couleur / capacité, suivi IMEI
    { k: 'a5-64-nr', groupName: 'Lakay A5', name: 'Téléphone Lakay A5 64 Go Noir', sku: 'LK-A5-64-NR', barcode: '2000000000101', cat: 'Téléphones', sup: 'Distribution Fictive SA', cost: '9500', price: '13500', min: 2, loc: 'Vitrine A', ser: true, attrs: { modele: 'A5', couleur: 'Noir', capacite: '64 Go' }, stock: 4, imei: 359990000001000 },
    { k: 'a5-128-bl', groupName: 'Lakay A5', name: 'Téléphone Lakay A5 128 Go Bleu', sku: 'LK-A5-128-BL', barcode: '2000000000102', cat: 'Téléphones', sup: 'Distribution Fictive SA', cost: '11500', price: '16500', min: 2, loc: 'Vitrine A', ser: true, attrs: { modele: 'A5', couleur: 'Bleu', capacite: '128 Go' }, stock: 3, imei: 359990000002000 },
    { k: 'x9-256-or', groupName: 'Lakay X9', name: 'Téléphone Lakay X9 256 Go Or', sku: 'LK-X9-256-OR', barcode: '2000000000103', cat: 'Téléphones', sup: 'Distribution Fictive SA', cost: '28000', price: '39500', min: 1, loc: 'Vitrine B', ser: true, attrs: { modele: 'X9', couleur: 'Or', capacite: '256 Go' }, stock: 2, imei: 359990000003000 },
    { k: 'flip', groupName: 'Lakay Flip', name: 'Téléphone simple Lakay Flip', sku: 'LK-FLIP-NR', barcode: '2000000000104', cat: 'Téléphones', sup: 'Grossiste Exemple', cost: '1800', price: '2900', min: 3, loc: 'Vitrine C', ser: true, attrs: { modele: 'Flip', couleur: 'Noir' }, stock: 5, imei: 359990000004000 },
    { k: 'cbl-c', name: 'Câble USB-C 1 m', sku: 'ACC-CBL-C1', barcode: '2000000000201', cat: 'Accessoires', sup: 'Import Imaginaire', cost: '150', price: '400', min: 10, loc: 'Tiroir 3', stock: 30 },
    { k: 'chg-20', name: 'Chargeur rapide 20 W', sku: 'ACC-CHG-20W', barcode: '2000000000202', cat: 'Accessoires', sup: 'Import Imaginaire', cost: '450', price: '1100', min: 5, loc: 'Tiroir 3', stock: 12 },
    { k: 'ecout', name: 'Écouteurs filaires', sku: 'ACC-ECO-FIL', barcode: '2000000000203', cat: 'Accessoires', sup: 'Import Imaginaire', cost: '200', price: '600', min: 8, loc: 'Présentoir 1', stock: 6 },
    { k: 'coque-a5', name: 'Coque silicone Lakay A5', sku: 'ACC-COQ-A5', barcode: '2000000000204', cat: 'Accessoires', sup: 'Grossiste Exemple', cost: '120', price: '450', min: 5, loc: 'Présentoir 2', stock: 20 },
    { k: 'verre', name: "Protection d'écran verre trempé", sku: 'ACC-VER-UNI', barcode: '2000000000205', cat: 'Accessoires', sup: 'Grossiste Exemple', cost: '80', price: '350', min: 10, loc: 'Présentoir 2', stock: 40 },
    { k: 'pb-10k', name: 'Batterie externe 10 000 mAh', sku: 'ACC-PB-10K', barcode: '2000000000206', cat: 'Accessoires', sup: 'Import Imaginaire', cost: '900', price: '1900', min: 3, loc: 'Présentoir 1', stock: 2 },
    { k: 'sim', name: 'Carte SIM (démo)', sku: 'SIM-DEMO', barcode: '2000000000301', cat: 'Recharges et SIM', sup: 'Grossiste Exemple', cost: '50', price: '150', min: 20, loc: 'Comptoir', stock: 50 },
    { k: 'ecran-a5', name: 'Écran de remplacement Lakay A5', sku: 'PCE-ECR-A5', barcode: '2000000000401', cat: 'Pièces et réparations', sup: 'Distribution Fictive SA', cost: '1500', price: '3500', min: 2, loc: 'Atelier', stock: 3 },
  ];
  for (const p of P) {
    ex(`prod:${p.k}`, 'product.upsert', {
      id: uuidFrom(`prod:${p.k}`), groupName: p.groupName || null, name: p.name, sku: p.sku, barcode: p.barcode, categoryId: cat(p.cat), supplierId: sup(p.sup),
      cost: p.cost, price: p.price, unit: 'unité', minStock: p.min, location: p.loc, serialized: !!p.ser, attributes: p.attrs || {},
    });
  }
  if (withStock) {
    ex('receipt:initial', 'stock.receive', {
      id: uuidFrom('receipt:initial'), reference: 'BL-DEMO-0001', reason: 'Stock initial de démonstration',
      lines: P.filter((p) => p.stock).map((p) => ({ productId: uuidFrom(`prod:${p.k}`), qty: p.stock, unitCost: p.cost, serials: p.ser ? imeis(p.imei, p.stock) : [] })),
    });
  }
  store.meta('seeded', store.clock());
  return { products: P.length, accounts: DEMO_ACCOUNTS.map(({ username, pin, role }) => ({ username, pin, role })) };
}

export const demoProductId = (k) => uuidFrom(`prod:${k}`);
