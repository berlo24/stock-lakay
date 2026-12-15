// Lectures (aucune modification). Les coûts et marges ne sont renvoyés qu'au propriétaire.
import { can } from './permissions.js';
import { cashSummary } from './handlers/cash.js';
import { qtyAt } from './handlers/inventory.js';
import { fail } from './errors.js';

const stripCost = (user, row) => {
  if (can(user, 'cost.read')) return row;
  const { cost_minor, unit_cost_minor, ...rest } = row;
  return rest;
};

export function listProducts(store, user, { q = '', categoryId, lowOnly, limit = 200 } = {}) {
  const like = `%${q.trim()}%`;
  let sql = `SELECT p.*, c.name category, s.name supplier, COALESCE(l.qty,0) qty
    FROM products p LEFT JOIN categories c ON c.id=p.category_id LEFT JOIN suppliers s ON s.id=p.supplier_id
    LEFT JOIN stock_levels l ON l.product_id=p.id AND l.store_id=?
    WHERE p.active=1 AND (p.name LIKE ? OR p.sku LIKE ? OR IFNULL(p.barcode,'') LIKE ? OR IFNULL(p.group_name,'') LIKE ?
      OR p.id IN (SELECT product_id FROM serials WHERE serial = ?))`;
  const args = [store.storeId, like, like, like, like, q.trim()];
  if (categoryId) { sql += ' AND p.category_id=?'; args.push(categoryId); }
  if (lowOnly) sql += ' AND COALESCE(l.qty,0) <= p.min_stock';
  sql += ' ORDER BY p.group_name, p.name LIMIT ?';
  args.push(limit);
  return store.db.prepare(sql).all(...args).map((r) => stripCost(user, { ...r, attributes: JSON.parse(r.attributes_json) }));
}

/** Recherche exacte pour le scan : code-barres, SKU ou IMEI. */
export function findByCode(store, user, code) {
  const c = String(code || '').trim();
  const serial = store.db.prepare("SELECT product_id, status FROM serials WHERE serial=?").get(c);
  const p = store.db.prepare('SELECT id FROM products WHERE active=1 AND (barcode=? OR sku=?)').get(c, c);
  const id = p?.id || serial?.product_id;
  if (!id) return null;
  return { product: getProduct(store, user, id, { movements: false }), serial: serial ? { serial: c, status: serial.status } : null };
}

export function getProduct(store, user, id, { movements = true } = {}) {
  const p = store.db.prepare(`SELECT p.*, c.name category, s.name supplier, COALESCE(l.qty,0) qty FROM products p
    LEFT JOIN categories c ON c.id=p.category_id LEFT JOIN suppliers s ON s.id=p.supplier_id
    LEFT JOIN stock_levels l ON l.product_id=p.id AND l.store_id=? WHERE p.id=?`).get(store.storeId, id);
  if (!p) fail('NOT_FOUND', 'Produit introuvable');
  const out = stripCost(user, { ...p, attributes: JSON.parse(p.attributes_json) });
  out.serialsInStock = p.serialized ? store.db.prepare("SELECT serial FROM serials WHERE product_id=? AND status='in_stock' ORDER BY serial").all(id).map((r) => r.serial) : [];
  if (movements) out.movements = listMovements(store, user, { productId: id, limit: 100 });
  return out;
}

export function listMovements(store, user, { productId, type, from, to, limit = 500 } = {}) {
  let sql = `SELECT m.*, p.name product, p.sku, u.display_name user FROM stock_movements m JOIN products p ON p.id=m.product_id
    LEFT JOIN users u ON u.id=m.user_id WHERE m.store_id=?`;
  const a = [store.storeId];
  if (productId) { sql += ' AND m.product_id=?'; a.push(productId); }
  if (type) { sql += ' AND m.type=?'; a.push(type); }
  if (from) { sql += ' AND m.created_at>=?'; a.push(from); }
  if (to) { sql += ' AND m.created_at<=?'; a.push(to); }
  sql += ' ORDER BY m.created_at DESC, m.rowid DESC LIMIT ?';
  a.push(limit);
  return store.db.prepare(sql).all(...a).map((r) => stripCost(user, { ...r, serials: r.serials_json ? JSON.parse(r.serials_json) : [] }));
}

export function reorderList(store, user) {
  return store.db.prepare(`SELECT p.id, p.name, p.sku, p.min_stock, p.cost_minor, s.name supplier, COALESCE(l.qty,0) qty,
      MAX(p.min_stock * 2 - COALESCE(l.qty,0), 0) suggested
    FROM products p LEFT JOIN stock_levels l ON l.product_id=p.id AND l.store_id=? LEFT JOIN suppliers s ON s.id=p.supplier_id
    WHERE p.active=1 AND COALESCE(l.qty,0) <= p.min_stock ORDER BY (COALESCE(l.qty,0) - p.min_stock), p.name`).all(store.storeId)
    .map((r) => stripCost(user, r));
}

export function getSale(store, user, idOrReceipt) {
  const s = store.db.prepare('SELECT s.*, u.display_name cashier FROM sales s JOIN users u ON u.id=s.user_id WHERE s.id=? OR s.receipt_no=?').get(idOrReceipt, idOrReceipt);
  if (!s) fail('NOT_FOUND', 'Vente introuvable');
  const lines = store.db.prepare('SELECT * FROM sale_lines WHERE sale_id=?').all(s.id).map((l) => {
    const returned = store.db.prepare('SELECT COALESCE(SUM(qty),0) q FROM return_lines WHERE sale_line_id=?').get(l.id).q;
    return stripCost(user, { ...l, serials: JSON.parse(l.serials_json), returnedQty: returned });
  });
  const payments = store.db.prepare('SELECT * FROM payments WHERE sale_id=? AND return_id IS NULL ORDER BY created_at, rowid').all(s.id);
  const returns = store.db.prepare('SELECT * FROM returns WHERE sale_id=?').all(s.id);
  return { ...s, tax: JSON.parse(s.tax_json), lines, payments, returns };
}

export function getReturn(store, user, id) {
  const r = store.db.prepare('SELECT r.*, s.receipt_no sale_receipt_no, u.display_name user FROM returns r JOIN sales s ON s.id=r.sale_id JOIN users u ON u.id=r.user_id WHERE r.id=? OR r.receipt_no=?').get(id, id);
  if (!r) fail('NOT_FOUND', 'Retour introuvable');
  r.lines = store.db.prepare('SELECT rl.*, sl.name, sl.sku FROM return_lines rl JOIN sale_lines sl ON sl.id=rl.sale_line_id WHERE rl.return_id=?').all(r.id).map((l) => ({ ...l, serials: JSON.parse(l.serials_json) }));
  r.payments = store.db.prepare('SELECT * FROM payments WHERE return_id=?').all(r.id);
  return r;
}

export function listSales(store, user, { from, to, status, limit = 200 } = {}) {
  let sql = 'SELECT s.id, s.receipt_no, s.status, s.total_minor, s.created_at, s.device_id, u.display_name cashier FROM sales s JOIN users u ON u.id=s.user_id WHERE 1=1';
  const a = [];
  if (!can(user, 'report.basic')) { sql += ' AND s.user_id=?'; a.push(user.id); }
  if (from) { sql += ' AND s.created_at>=?'; a.push(from); }
  if (to) { sql += ' AND s.created_at<=?'; a.push(to); }
  if (status) { sql += ' AND s.status=?'; a.push(status); }
  sql += ' ORDER BY s.created_at DESC LIMIT ?';
  a.push(limit);
  return store.db.prepare(sql).all(...a);
}

export function currentCashSession(store, deviceId) {
  const s = store.db.prepare("SELECT id FROM cash_sessions WHERE status='open' AND device_id=? ORDER BY opened_at DESC LIMIT 1").get(deviceId || store.deviceId);
  return s ? cashSummary(store.db, s.id) : null;
}
export function getCashSession(store, id) { return cashSummary(store.db, id); }
export function listCashSessions(store, { limit = 50 } = {}) {
  return store.db.prepare('SELECT c.*, u.display_name user FROM cash_sessions c JOIN users u ON u.id=c.user_id ORDER BY opened_at DESC LIMIT ?').all(limit)
    .map((c) => ({ ...c, opening: JSON.parse(c.opening_json), expected: c.expected_json && JSON.parse(c.expected_json), counted: c.counted_json && JSON.parse(c.counted_json), diff: c.diff_json && JSON.parse(c.diff_json), electronic: c.electronic_json && JSON.parse(c.electronic_json) }));
}

/** Écarts à résoudre : comptages en attente (avec l'historique depuis le comptage) et autres anomalies. */
export function listDiscrepancies(store, user, { includeResolved = false } = {}) {
  const ctx = { db: store.db, storeId: store.storeId };
  const counts = store.db.prepare(`SELECT cl.*, p.name product, p.sku, u.display_name counted_by_name, r.display_name resolved_by_name
      FROM count_lines cl JOIN products p ON p.id=cl.product_id JOIN users u ON u.id=cl.counted_by LEFT JOIN users r ON r.id=cl.resolved_by
      WHERE ${includeResolved ? "cl.status != 'matched'" : "cl.status='pending'"} ORDER BY cl.counted_at DESC`).all()
    .map((l) => {
      const current = store.db.prepare('SELECT COALESCE(qty,0) q FROM stock_levels WHERE store_id=? AND product_id=?').get(store.storeId, l.product_id)?.q ?? 0;
      const since = listMovements(store, user, { productId: l.product_id, from: l.counted_at }).filter((m) => m.created_at > l.counted_at && m.ref_id !== l.id);
      const sys = qtyAt(ctx, l.product_id, l.counted_at);
      return {
        ...l, currentQty: current, systemQtyRecomputed: sys, difference: l.counted_qty - sys,
        proposedFinalQty: current + (l.counted_qty - sys), movementsSinceCount: since,
      };
    });
  const others = store.db.prepare(`SELECT d.*, p.name product FROM discrepancies d LEFT JOIN products p ON p.id=d.product_id
      ${includeResolved ? '' : "WHERE d.status='open'"} ORDER BY d.created_at DESC`).all().map((d) => ({ ...d, detail: JSON.parse(d.detail_json) }));
  return { counts, others };
}

export function auditLog(store, { limit = 300 } = {}) {
  return store.db.prepare('SELECT a.*, u.display_name user FROM audit_log a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT ?').all(limit)
    .map((a) => ({ ...a, detail: JSON.parse(a.detail_json || '{}') }));
}

/** Tableau de bord. La marge brute utilise le coût enregistré sur chaque ligne au moment de la vente. */
export function dashboard(store, user, { from, to } = {}) {
  const f = from || new Date(Date.parse(store.clock()) - 0).toISOString().slice(0, 10) + 'T00:00:00.000Z';
  const t = to || '9999-12-31';
  const db = store.db;
  const sales = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(total_minor),0) total, COALESCE(SUM(tax_minor),0) tax FROM sales WHERE status='completed' AND completed_at>=? AND completed_at<=?").get(f, t);
  const refunds = db.prepare('SELECT COUNT(*) n, COALESCE(SUM(refund_htg_minor),0) total FROM returns WHERE created_at>=? AND created_at<=?').get(f, t);
  const top = db.prepare(`SELECT sl.product_id, sl.name, SUM(sl.qty) qty, SUM(sl.line_total_minor) revenue FROM sale_lines sl JOIN sales s ON s.id=sl.sale_id
     WHERE s.status='completed' AND s.completed_at>=? AND s.completed_at<=? GROUP BY sl.product_id ORDER BY qty DESC, revenue DESC LIMIT 5`).all(f, t);
  const out = {
    from: f, to: t,
    netSalesMinor: sales.total - refunds.total, grossSalesMinor: sales.total, refundsMinor: refunds.total,
    transactions: sales.n, returns: refunds.n, taxMinor: sales.tax, topProducts: top,
    lowStock: reorderList(store, user).slice(0, 10).map(({ cost_minor, ...r }) => r),
  };
  if (can(user, 'report.margin')) {
    // marge = CA HT (TTC - part de taxe) - coût historique ; retours déduits au prorata
    const lines = db.prepare(`SELECT sl.line_total_minor lt, sl.qty, sl.unit_cost_minor uc, s.total_minor st, s.tax_minor tx FROM sale_lines sl JOIN sales s ON s.id=sl.sale_id
       WHERE s.status='completed' AND s.completed_at>=? AND s.completed_at<=?`).all(f, t);
    let revenue = 0, cost = 0;
    for (const l of lines) { const net = l.st ? Math.round(l.lt - (l.lt * l.tx) / l.st) : 0; revenue += net; cost += l.uc * l.qty; }
    const rl = db.prepare(`SELECT rl.refund_minor rf, rl.qty, sl.unit_cost_minor uc, rl.resellable, s.total_minor st, s.tax_minor tx FROM return_lines rl
       JOIN returns r ON r.id=rl.return_id JOIN sale_lines sl ON sl.id=rl.sale_line_id JOIN sales s ON s.id=r.sale_id WHERE r.created_at>=? AND r.created_at<=?`).all(f, t);
    for (const l of rl) { revenue -= l.st ? Math.round(l.rf - (l.rf * l.tx) / l.st) : 0; if (l.resellable) cost -= l.uc * l.qty; }
    out.netRevenueExTaxMinor = revenue; out.costOfGoodsMinor = cost; out.grossMarginMinor = revenue - cost;
    out.grossMarginPct = revenue ? Math.round(((revenue - cost) / revenue) * 1000) / 10 : 0;
  }
  return out;
}

/** Instantané de stock pour le mobile (consultation et comptage hors ligne). */
export function stockSnapshot(store, user) {
  return {
    generatedAt: store.clock(),
    products: listProducts(store, user, { limit: 100000 }).map((p) => ({ id: p.id, name: p.name, sku: p.sku, barcode: p.barcode, qty: p.qty, minStock: p.min_stock, priceMinor: p.price_minor, location: p.location, serialized: !!p.serialized, category: p.category, groupName: p.group_name, attributes: p.attributes })),
    serials: store.db.prepare("SELECT serial, product_id FROM serials WHERE status='in_stock'").all(),
  };
}
