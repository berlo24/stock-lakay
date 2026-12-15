// Migrations versionnées. Chaque entrée est appliquée une seule fois (table schema_migrations).
// store_id est présent dès la v1 pour préparer le multi-magasins et les transferts entre dépôts.
export const MIGRATIONS = [
  {
    version: 1,
    name: 'schema_initial',
    sql: `
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE stores (id TEXT PRIMARY KEY, name TEXT NOT NULL, address TEXT, created_at TEXT NOT NULL);

CREATE TABLE users (
  id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','manager','cashier')),
  pin_hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
);
CREATE TABLE auth_sessions (token TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL);

CREATE TABLE categories (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, options_json TEXT NOT NULL DEFAULT '{}');
CREATE TABLE suppliers (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, phone TEXT);

CREATE TABLE products (
  id TEXT PRIMARY KEY, group_name TEXT, name TEXT NOT NULL,
  category_id TEXT REFERENCES categories(id), sku TEXT NOT NULL UNIQUE, barcode TEXT,
  supplier_id TEXT REFERENCES suppliers(id),
  cost_minor INTEGER NOT NULL DEFAULT 0, price_minor INTEGER NOT NULL,
  unit TEXT NOT NULL DEFAULT 'unité', min_stock INTEGER NOT NULL DEFAULT 0, location TEXT,
  serialized INTEGER NOT NULL DEFAULT 0, attributes_json TEXT NOT NULL DEFAULT '{}',
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX idx_products_barcode ON products(barcode);

CREATE TABLE stock_levels (
  store_id TEXT NOT NULL, product_id TEXT NOT NULL REFERENCES products(id),
  qty INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, PRIMARY KEY (store_id, product_id)
);
CREATE TABLE stock_movements (
  id TEXT PRIMARY KEY, op_id TEXT NOT NULL, store_id TEXT NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id),
  type TEXT NOT NULL, qty INTEGER NOT NULL, unit_cost_minor INTEGER, reason TEXT,
  ref_type TEXT, ref_id TEXT, serials_json TEXT, user_id TEXT, device_id TEXT, created_at TEXT NOT NULL
);
CREATE INDEX idx_mov_product ON stock_movements(product_id, created_at);
CREATE INDEX idx_mov_op ON stock_movements(op_id);

CREATE TABLE serials (
  id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES products(id), serial TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('in_stock','sold','damaged','lost')),
  sale_line_id TEXT, updated_at TEXT NOT NULL
);

CREATE TABLE exchange_rates (id TEXT PRIMARY KEY, rate TEXT NOT NULL, set_by TEXT, created_at TEXT NOT NULL);

CREATE TABLE cash_sessions (
  id TEXT PRIMARY KEY, store_id TEXT NOT NULL, device_id TEXT NOT NULL, user_id TEXT NOT NULL,
  opened_at TEXT NOT NULL, opening_json TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('open','closed')),
  closed_at TEXT, closed_by TEXT, expected_json TEXT, counted_json TEXT, diff_json TEXT, electronic_json TEXT, note TEXT
);

CREATE TABLE sales (
  id TEXT PRIMARY KEY, receipt_no TEXT NOT NULL UNIQUE, store_id TEXT NOT NULL, cash_session_id TEXT,
  user_id TEXT NOT NULL, device_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('completed','pending','cancelled')),
  subtotal_minor INTEGER NOT NULL, discount_minor INTEGER NOT NULL, tax_minor INTEGER NOT NULL,
  total_minor INTEGER NOT NULL, tax_json TEXT NOT NULL, rate TEXT,
  paid_htg_minor INTEGER NOT NULL DEFAULT 0, change_htg_minor INTEGER NOT NULL DEFAULT 0,
  change_currency TEXT, change_amount_minor INTEGER NOT NULL DEFAULT 0,
  discount_approved_by TEXT, created_at TEXT NOT NULL, completed_at TEXT
);
CREATE TABLE sale_lines (
  id TEXT PRIMARY KEY, sale_id TEXT NOT NULL REFERENCES sales(id), product_id TEXT NOT NULL REFERENCES products(id),
  name TEXT NOT NULL, sku TEXT NOT NULL, qty INTEGER NOT NULL CHECK (qty > 0),
  unit_price_minor INTEGER NOT NULL, discount_minor INTEGER NOT NULL DEFAULT 0,
  line_total_minor INTEGER NOT NULL, unit_cost_minor INTEGER NOT NULL, serials_json TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE payments (
  id TEXT PRIMARY KEY, sale_id TEXT, return_id TEXT, cash_session_id TEXT,
  direction TEXT NOT NULL CHECK (direction IN ('in','out')),
  method TEXT NOT NULL CHECK (method IN ('cash','card','moncash','natcash','other')),
  currency TEXT NOT NULL, amount_minor INTEGER NOT NULL, rate TEXT, amount_htg_minor INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('confirmed','pending')), reference TEXT, kind TEXT NOT NULL DEFAULT 'payment',
  created_at TEXT NOT NULL
);
CREATE INDEX idx_pay_session ON payments(cash_session_id);

CREATE TABLE returns (
  id TEXT PRIMARY KEY, sale_id TEXT NOT NULL REFERENCES sales(id), receipt_no TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL, approved_by TEXT, cash_session_id TEXT, reason TEXT,
  refund_htg_minor INTEGER NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE return_lines (
  id TEXT PRIMARY KEY, return_id TEXT NOT NULL REFERENCES returns(id), sale_line_id TEXT NOT NULL REFERENCES sale_lines(id),
  product_id TEXT NOT NULL, qty INTEGER NOT NULL CHECK (qty > 0), resellable INTEGER NOT NULL,
  serials_json TEXT NOT NULL DEFAULT '[]', refund_minor INTEGER NOT NULL
);

CREATE TABLE count_sessions (id TEXT PRIMARY KEY, name TEXT NOT NULL, status TEXT NOT NULL, created_by TEXT, created_at TEXT NOT NULL);
CREATE TABLE count_lines (
  id TEXT PRIMARY KEY, count_session_id TEXT, product_id TEXT NOT NULL REFERENCES products(id),
  counted_qty INTEGER NOT NULL, snapshot_qty INTEGER, snapshot_at TEXT, system_qty_at_count INTEGER NOT NULL,
  counted_at TEXT NOT NULL, counted_by TEXT NOT NULL, device_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending','matched','resolved')),
  resolution TEXT, final_qty INTEGER, adjustment_qty INTEGER, movement_id TEXT,
  resolved_by TEXT, resolved_at TEXT, note TEXT
);

CREATE TABLE discrepancies (
  id TEXT PRIMARY KEY, type TEXT NOT NULL, product_id TEXT, ref_id TEXT, detail_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open','resolved')), created_at TEXT NOT NULL,
  resolved_by TEXT, resolved_at TEXT, resolution TEXT
);

CREATE TABLE audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, user_id TEXT, device_id TEXT, op_id TEXT, action TEXT NOT NULL, detail_json TEXT);

-- Journal des opérations : base de la synchronisation idempotente.
CREATE TABLE ops (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, type TEXT NOT NULL, payload TEXT NOT NULL,
  user_id TEXT, device_id TEXT NOT NULL, created_at TEXT NOT NULL, received_at TEXT NOT NULL,
  pushed INTEGER NOT NULL DEFAULT 0, result TEXT
);
CREATE TABLE sync_state (key TEXT PRIMARY KEY, value TEXT);
`,
  },
];

export function migrate(db) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT, applied_at TEXT NOT NULL)');
  const done = new Set(db.prepare('SELECT version FROM schema_migrations').all().map((r) => r.version));
  const applied = [];
  for (const m of MIGRATIONS) {
    if (done.has(m.version)) continue;
    db.transaction(() => {
      db.exec(m.sql);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?,?,?)').run(m.version, m.name, new Date().toISOString());
    })();
    applied.push(m.version);
  }
  return applied;
}
