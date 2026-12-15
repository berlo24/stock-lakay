// Import / export CSV. L'import se fait en deux temps : aperçu validé, puis validation (opération stock.import).
import { toMinor, fromMinor } from './money.js';
import { uuid } from './ids.js';
import { can } from './permissions.js';

export function parseCsv(text) {
  const src = String(text).replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] || '';
  const sep = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) {
      if (ch === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') q = false;
      else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return { sep, rows };
}

const ALIASES = {
  name: ['nom', 'name', 'produit', 'non'], category: ['categorie', 'catégorie', 'category', 'kategori'], sku: ['sku', 'reference', 'référence'],
  barcode: ['code_barres', 'code-barres', 'codebarres', 'barcode', 'ean'], supplier: ['fournisseur', 'supplier'],
  cost: ['cout', 'coût', 'cout_achat', 'coût_achat', 'cost'], price: ['prix', 'prix_vente', 'price'], unit: ['unite', 'unité', 'unit'],
  minStock: ['stock_min', 'stock_minimum', 'min'], location: ['emplacement', 'location'], serialized: ['serialise', 'sérialisé', 'imei_requis', 'serialized'],
  initialQty: ['stock_initial', 'quantite', 'quantité', 'qty', 'stock'], serials: ['imei', 'series', 'numeros_serie', 'numéros_série', 'serials'],
  groupName: ['groupe', 'modele_parent', 'group'], model: ['modele', 'modèle', 'model'], color: ['couleur', 'color'], capacity: ['capacite', 'capacité', 'capacity'],
};

export const CSV_TEMPLATE = 'nom;categorie;sku;code_barres;fournisseur;cout;prix;unite;stock_min;emplacement;serialise;stock_initial;imei;groupe;modele;couleur;capacite\n'
  + 'Téléphone Lakay A5 64 Go Noir;Téléphones;LK-A5-64-NR;2000000000101;Distribution Fictive SA;9500;13500;unité;2;Vitrine A;oui;2;359990000000101|359990000000102;Lakay A5;A5;Noir;64 Go\n'
  + 'Câble USB-C 1 m;Accessoires;ACC-CBL-C1;2000000000201;Import Imaginaire;150;400;unité;10;Tiroir 3;non;25;;;;;\n';

const truthy = (v) => ['oui', 'o', 'yes', 'y', '1', 'true', 'wi', 'x'].includes(String(v || '').trim().toLowerCase());

/** Aperçu : renvoie les lignes valides normalisées et les lignes rejetées avec leurs motifs. */
export function previewImport(store, text) {
  const { rows } = parseCsv(text);
  if (rows.length < 2) return { valid: [], rejected: [{ line: 1, errors: ['Fichier vide ou sans ligne de données'] }], columns: [] };
  const header = rows[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
  const idx = {};
  for (const [k, al] of Object.entries(ALIASES)) idx[k] = header.findIndex((h) => al.includes(h));
  const missing = ['name', 'sku', 'price'].filter((k) => idx[k] < 0);
  if (missing.length) return { valid: [], rejected: [{ line: 1, errors: [`Colonnes obligatoires manquantes : ${missing.map((m) => ALIASES[m][0]).join(', ')}`] }], columns: header };

  const seenSku = new Set(), seenSerial = new Set();
  const valid = [], rejected = [];
  rows.slice(1).forEach((r, i) => {
    const line = i + 2;
    const g = (k) => (idx[k] >= 0 ? String(r[idx[k]] ?? '').trim() : '');
    const errors = [];
    const name = g('name'), sku = g('sku');
    if (!name) errors.push('Nom manquant');
    if (!sku) errors.push('SKU manquant');
    else if (seenSku.has(sku)) errors.push(`SKU en double dans le fichier : ${sku}`);
    else if (store.db.prepare('SELECT 1 FROM products WHERE sku=?').get(sku)) errors.push(`SKU déjà existant : ${sku}`);
    let priceMinor, costMinor = 0;
    try { priceMinor = toMinor(g('price')); if (priceMinor < 0) throw new Error(); } catch { errors.push(`Prix invalide : « ${g('price')} »`); }
    if (g('cost')) { try { costMinor = toMinor(g('cost')); if (costMinor < 0) throw new Error(); } catch { errors.push(`Coût invalide : « ${g('cost')} »`); } }
    const initialQty = g('initialQty') === '' ? 0 : Number(g('initialQty'));
    if (!Number.isInteger(initialQty) || initialQty < 0) errors.push(`Stock initial invalide : « ${g('initialQty')} »`);
    const minStock = g('minStock') === '' ? 0 : Number(g('minStock'));
    if (!Number.isInteger(minStock) || minStock < 0) errors.push(`Stock minimum invalide : « ${g('minStock')} »`);
    const serialized = truthy(g('serialized'));
    const serials = g('serials') ? g('serials').split(/[|,\s]+/).filter(Boolean) : [];
    if (serialized && Number.isInteger(initialQty) && serials.length !== initialQty) errors.push(`Produit sérialisé : ${initialQty} IMEI attendus, ${serials.length} fournis`);
    if (!serialized && serials.length) errors.push('IMEI fournis pour un produit non sérialisé');
    for (const s of serials) {
      if (seenSerial.has(s)) errors.push(`IMEI en double dans le fichier : ${s}`);
      else if (store.db.prepare('SELECT 1 FROM serials WHERE serial=?').get(s)) errors.push(`IMEI déjà connu : ${s}`);
    }
    const raw = Object.fromEntries(header.map((h, j) => [h, r[j] ?? '']));
    if (errors.length) { rejected.push({ line, raw, errors }); return; }
    seenSku.add(sku); serials.forEach((s) => seenSerial.add(s));
    const attributes = {};
    if (g('model')) attributes.modele = g('model');
    if (g('color')) attributes.couleur = g('color');
    if (g('capacity')) attributes.capacite = g('capacity');
    valid.push({
      line, productId: uuid(), categoryId: uuid(), supplierId: uuid(), name, sku, barcode: g('barcode') || null, category: g('category') || null,
      supplier: g('supplier') || null, costMinor, priceMinor, unit: g('unit') || 'unité', minStock, location: g('location') || null,
      serialized, initialQty, serials, groupName: g('groupName') || null, attributes,
    });
  });
  return { valid, rejected, columns: header };
}

export function rejectedReportCsv(rejected) {
  const lines = ['ligne;motifs;contenu'];
  for (const r of rejected) lines.push([r.line, csvCell(r.errors.join(' | ')), csvCell(JSON.stringify(r.raw || {}))].join(';'));
  return lines.join('\n');
}

const csvCell = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[;"\n,]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const toCsv = (header, rows) => '﻿' + [header.join(';'), ...rows.map((r) => r.map(csvCell).join(';'))].join('\n');

export function exportProductsCsv(store, user) {
  const showCost = can(user, 'cost.read');
  const rows = store.db.prepare(`SELECT p.*, c.name category, s.name supplier, COALESCE(l.qty,0) qty FROM products p
    LEFT JOIN categories c ON c.id=p.category_id LEFT JOIN suppliers s ON s.id=p.supplier_id LEFT JOIN stock_levels l ON l.product_id=p.id AND l.store_id=?
    ORDER BY p.name`).all(store.storeId);
  const header = ['nom', 'categorie', 'sku', 'code_barres', 'fournisseur', ...(showCost ? ['cout'] : []), 'prix', 'unite', 'stock_min', 'emplacement', 'serialise', 'stock', 'groupe', 'attributs'];
  return toCsv(header, rows.map((p) => [p.name, p.category, p.sku, p.barcode, p.supplier, ...(showCost ? [fromMinor(p.cost_minor)] : []), fromMinor(p.price_minor),
    p.unit, p.min_stock, p.location, p.serialized ? 'oui' : 'non', p.qty, p.group_name, p.attributes_json]));
}

export function exportMovementsCsv(store, user, { from, to } = {}) {
  let sql = `SELECT m.*, p.name product, p.sku, u.display_name user FROM stock_movements m JOIN products p ON p.id=m.product_id LEFT JOIN users u ON u.id=m.user_id WHERE 1=1`;
  const a = [];
  if (from) { sql += ' AND m.created_at>=?'; a.push(from); }
  if (to) { sql += ' AND m.created_at<=?'; a.push(to); }
  const rows = store.db.prepare(sql + ' ORDER BY m.created_at, m.rowid').all(...a);
  return toCsv(['date', 'type', 'produit', 'sku', 'quantite', 'motif', 'reference', 'utilisateur', 'appareil', 'series'],
    rows.map((m) => [m.created_at, m.type, m.product, m.sku, m.qty, m.reason, m.ref_id, m.user, m.device_id, m.serials_json ? JSON.parse(m.serials_json).join('|') : '']));
}
