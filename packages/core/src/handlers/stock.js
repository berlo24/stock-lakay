import { fail } from '../errors.js';
import { uuid } from '../ids.js';
import { toMinor } from '../money.js';

const ADJUST_TYPES = {
  exit: { sign: -1, label: 'Sortie' },
  loss: { sign: -1, label: 'Perte' },
  damaged: { sign: -1, label: 'Article endommagé' },
  supplier_return: { sign: -1, label: 'Retour fournisseur' },
  correction: { sign: 0, label: 'Correction' },
};

function product(ctx, id) {
  const p = ctx.db.prepare('SELECT * FROM products WHERE id=?').get(id);
  if (!p) fail('NOT_FOUND', `Produit introuvable : ${id}`);
  return p;
}

function cleanSerials(list) {
  const out = (list || []).map((s) => String(s).trim()).filter(Boolean);
  if (new Set(out).size !== out.length) fail('VALIDATION', 'Numéro de série / IMEI en double dans la saisie');
  return out;
}

export function validateIncomingSerials(ctx, p, qty, serials) {
  if (!p.serialized) return [];
  const list = cleanSerials(serials);
  if (list.length !== qty) fail('VALIDATION', `« ${p.name} » est suivi par numéro de série : ${qty} numéro(s) requis, ${list.length} saisi(s)`);
  for (const s of list) {
    const ex = ctx.db.prepare('SELECT status FROM serials WHERE serial=?').get(s);
    if (ex && ex.status === 'in_stock') fail('VALIDATION', `Le numéro ${s} est déjà en stock`);
  }
  return list;
}

export function receiveSerials(ctx, productId, serials) {
  for (const s of serials) {
    const ex = ctx.db.prepare('SELECT id, status FROM serials WHERE serial=?').get(s);
    if (ex) {
      if (ex.status === 'in_stock') ctx.discrepancy('serial_conflict', productId, s, { serial: s, note: 'Numéro déjà en stock lors de la réception synchronisée' });
      ctx.db.prepare("UPDATE serials SET status='in_stock', product_id=?, sale_line_id=NULL, updated_at=? WHERE id=?").run(productId, ctx.at, ex.id);
    } else {
      ctx.db.prepare("INSERT INTO serials (id,product_id,serial,status,updated_at) VALUES (?,?,?,'in_stock',?)").run(`${ctx.opId}:${s}`, productId, s, ctx.at);
    }
  }
}

export const stockHandlers = {
  /** Entrée de marchandises. */
  'stock.receive': {
    prepare(ctx, input) {
      ctx.assert('stock.receive');
      if (!input.lines?.length) fail('VALIDATION', 'Aucune ligne de réception');
      const lines = input.lines.map((l) => {
        const p = product(ctx, l.productId);
        const qty = Number(l.qty);
        if (!Number.isInteger(qty) || qty <= 0) fail('VALIDATION', `Quantité invalide pour « ${p.name} »`);
        const unitCost = l.unitCost !== undefined && l.unitCost !== '' ? toMinor(l.unitCost) : p.cost_minor;
        return { productId: p.id, qty, unitCost, serials: validateIncomingSerials(ctx, p, qty, l.serials) };
      });
      return { id: input.id || uuid(), reference: input.reference || null, supplierId: input.supplierId || null, reason: input.reason || 'Réception fournisseur', lines };
    },
    apply(ctx, p) {
      for (const l of p.lines) {
        if (l.serials.length) receiveSerials(ctx, l.productId, l.serials);
        ctx.move({ productId: l.productId, type: 'receipt', qty: l.qty, unitCost: l.unitCost, reason: p.reason, refType: 'receipt', refId: p.reference || p.id, serials: l.serials.length ? l.serials : null });
        // Le coût d'achat de la fiche suit la dernière réception (coût historique conservé sur chaque vente).
        ctx.db.prepare('UPDATE products SET cost_minor=?, updated_at=? WHERE id=?').run(l.unitCost, ctx.at, l.productId);
      }
      ctx.audit('stock.receive', { id: p.id, reference: p.reference, lines: p.lines.map((l) => ({ productId: l.productId, qty: l.qty })) });
      return { id: p.id };
    },
  },

  /** Sorties, pertes, articles endommagés, retours fournisseur et corrections. */
  'stock.adjust': {
    prepare(ctx, input) {
      ctx.assert('stock.adjust');
      const t = ADJUST_TYPES[input.type];
      if (!t) fail('VALIDATION', 'Type de mouvement invalide');
      const p = product(ctx, input.productId);
      if (!input.reason || String(input.reason).trim().length < 3) fail('VALIDATION', 'Le motif est obligatoire');
      let qty = Number(input.qty);
      if (!Number.isInteger(qty) || qty === 0) fail('VALIDATION', 'Quantité invalide');
      if (t.sign) qty = t.sign * Math.abs(qty);
      let serials = [];
      if (p.serialized) {
        serials = cleanSerials(input.serials);
        if (serials.length !== Math.abs(qty)) fail('VALIDATION', `${Math.abs(qty)} numéro(s) de série requis`);
        for (const s of serials) {
          const r = ctx.db.prepare('SELECT status, product_id FROM serials WHERE serial=?').get(s);
          if (qty < 0 && (!r || r.status !== 'in_stock' || r.product_id !== p.id)) fail('VALIDATION', `Le numéro ${s} n'est pas en stock pour ce produit`);
          if (qty > 0 && r?.status === 'in_stock') fail('VALIDATION', `Le numéro ${s} est déjà en stock`);
        }
      }
      return { productId: p.id, type: input.type, qty, reason: String(input.reason).trim(), serials };
    },
    apply(ctx, p) {
      const prod = ctx.db.prepare('SELECT cost_minor FROM products WHERE id=?').get(p.productId);
      if (p.serials.length) {
        if (p.qty > 0) receiveSerials(ctx, p.productId, p.serials);
        else {
          const status = p.type === 'damaged' ? 'damaged' : 'lost';
          for (const s of p.serials) ctx.db.prepare('UPDATE serials SET status=?, updated_at=? WHERE serial=?').run(status, ctx.at, s);
        }
      }
      ctx.move({ productId: p.productId, type: p.type, qty: p.qty, unitCost: prod?.cost_minor, reason: p.reason, refType: 'adjustment', serials: p.serials.length ? p.serials : null });
      ctx.audit('stock.adjust', p);
      return { ok: true };
    },
  },

  /** Import CSV validé : crée catégories, fournisseurs, produits et le stock initial comme mouvement. */
  'stock.import': {
    prepare(ctx, input) {
      ctx.assert('stock.import');
      if (!input.rows?.length) fail('VALIDATION', 'Aucune ligne valide à importer');
      return { rows: input.rows, fileName: input.fileName || null };
    },
    apply(ctx, { rows, fileName }) {
      let created = 0, initialUnits = 0;
      for (const r of rows) {
        let categoryId = null, supplierId = null;
        if (r.category) {
          categoryId = ctx.db.prepare('SELECT id FROM categories WHERE name=?').get(r.category)?.id;
          if (!categoryId) { categoryId = r.categoryId; ctx.db.prepare("INSERT INTO categories (id,name,options_json) VALUES (?,?,'{}')").run(categoryId, r.category); }
        }
        if (r.supplier) {
          supplierId = ctx.db.prepare('SELECT id FROM suppliers WHERE name=?').get(r.supplier)?.id;
          if (!supplierId) { supplierId = r.supplierId; ctx.db.prepare('INSERT INTO suppliers (id,name) VALUES (?,?)').run(supplierId, r.supplier); }
        }
        const exists = ctx.db.prepare('SELECT id FROM products WHERE sku=?').get(r.sku);
        const pid = exists?.id || r.productId;
        ctx.db.prepare(`INSERT INTO products (id,group_name,name,category_id,sku,barcode,supplier_id,cost_minor,price_minor,unit,min_stock,location,serialized,attributes_json,active,created_at,updated_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)
          ON CONFLICT(id) DO UPDATE SET name=excluded.name, price_minor=excluded.price_minor, cost_minor=excluded.cost_minor, updated_at=excluded.updated_at`)
          .run(pid, r.groupName || null, r.name, categoryId, r.sku, r.barcode || null, supplierId, r.costMinor, r.priceMinor, r.unit || 'unité',
            r.minStock || 0, r.location || null, r.serialized ? 1 : 0, JSON.stringify(r.attributes || {}), ctx.at, ctx.at);
        ctx.db.prepare('INSERT OR IGNORE INTO stock_levels (store_id,product_id,qty,updated_at) VALUES (?,?,0,?)').run(ctx.storeId, pid, ctx.at);
        if (!exists) created++;
        if (r.initialQty > 0) {
          if (r.serials?.length) receiveSerials(ctx, pid, r.serials);
          ctx.move({ productId: pid, type: 'initial', qty: r.initialQty, unitCost: r.costMinor, reason: `Stock initial (import ${fileName || 'CSV'})`, refType: 'import', serials: r.serials?.length ? r.serials : null });
          initialUnits += r.initialQty;
        }
      }
      ctx.audit('stock.import', { fileName, rows: rows.length, created, initialUnits });
      return { imported: rows.length, created, initialUnits };
    },
  },
};
