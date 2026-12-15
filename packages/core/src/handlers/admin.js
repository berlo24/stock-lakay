import { fail } from '../errors.js';
import { uuid } from '../ids.js';
import { hashPin } from '../auth.js';
import { ROLES } from '../permissions.js';
import { normalizeRate, toMinor } from '../money.js';

const ALLOWED_SETTINGS = ['storeName', 'storeAddress', 'storePhone', 'tax', 'cashierMaxDiscountPct', 'managerMaxDiscountPct',
  'offlineSaleDeviceId', 'receiptFooter', 'defaultLanguage', 'businessType'];

export const adminHandlers = {
  'settings.update': {
    prepare(ctx, input) {
      ctx.assert('settings.write');
      const values = {};
      for (const [k, v] of Object.entries(input.values || {})) {
        if (!ALLOWED_SETTINGS.includes(k)) fail('VALIDATION', `Paramètre inconnu : ${k}`);
        values[k] = v;
      }
      if (values.tax) {
        const r = Number(values.tax.ratePct);
        if (!(r >= 0 && r < 100)) fail('VALIDATION', 'Taux de taxe invalide');
        values.tax = { enabled: !!values.tax.enabled, name: String(values.tax.name || 'Taxe'), ratePct: String(values.tax.ratePct), inclusive: !!values.tax.inclusive };
      }
      return { values };
    },
    apply(ctx, { values }) {
      const st = ctx.db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
      for (const [k, v] of Object.entries(values)) st.run(k, JSON.stringify(v));
      ctx.audit('settings.update', values);
      return { ok: true };
    },
  },

  'user.create': {
    prepare(ctx, input) {
      ctx.assert('user.write');
      const username = String(input.username || '').trim().toLowerCase();
      if (!/^[a-z0-9._-]{3,30}$/.test(username)) fail('VALIDATION', "Nom d'utilisateur invalide (3 à 30 caractères a-z, 0-9, . _ -)");
      if (!ROLES.includes(input.role)) fail('VALIDATION', 'Rôle invalide');
      if (ctx.db.prepare('SELECT 1 FROM users WHERE username=?').get(username)) fail('VALIDATION', "Ce nom d'utilisateur existe déjà");
      return { id: input.id || uuid(), username, displayName: String(input.displayName || username), role: input.role, pinHash: input.pinHash || hashPin(input.pin) };
    },
    apply(ctx, p) {
      if (ctx.db.prepare('SELECT 1 FROM users WHERE id=?').get(p.id)) return { id: p.id };
      ctx.db.prepare('INSERT INTO users (id,username,display_name,role,pin_hash,active,created_at) VALUES (?,?,?,?,?,1,?)')
        .run(p.id, p.username, p.displayName, p.role, p.pinHash, ctx.at);
      ctx.audit('user.create', { id: p.id, username: p.username, role: p.role });
      return { id: p.id };
    },
  },

  'user.update': {
    prepare(ctx, input) {
      ctx.assert('user.write');
      const u = ctx.db.prepare('SELECT * FROM users WHERE id=?').get(input.id);
      if (!u) fail('NOT_FOUND', 'Utilisateur introuvable');
      if (input.role && !ROLES.includes(input.role)) fail('VALIDATION', 'Rôle invalide');
      const p = { id: u.id };
      if (input.displayName) p.displayName = String(input.displayName);
      if (input.role) p.role = input.role;
      if (input.active !== undefined) p.active = input.active ? 1 : 0;
      if (input.pin) p.pinHash = hashPin(input.pin);
      if (u.id === ctx.user.id && (p.active === 0 || (p.role && p.role !== 'owner'))) fail('VALIDATION', 'Vous ne pouvez pas retirer vos propres droits de propriétaire');
      return p;
    },
    apply(ctx, p) {
      const sets = [], vals = [];
      if (p.displayName) { sets.push('display_name=?'); vals.push(p.displayName); }
      if (p.role) { sets.push('role=?'); vals.push(p.role); }
      if (p.active !== undefined) { sets.push('active=?'); vals.push(p.active); }
      if (p.pinHash) { sets.push('pin_hash=?'); vals.push(p.pinHash); }
      if (sets.length) ctx.db.prepare(`UPDATE users SET ${sets.join(',')} WHERE id=?`).run(...vals, p.id);
      if (p.active === 0) ctx.db.prepare('DELETE FROM auth_sessions WHERE user_id=?').run(p.id);
      ctx.audit('user.update', { id: p.id, role: p.role, active: p.active, pinChanged: !!p.pinHash });
      return { id: p.id };
    },
  },

  'rate.set': {
    prepare(ctx, input) {
      ctx.assert('rate.set');
      return { id: input.id || uuid(), rate: normalizeRate(input.rate) };
    },
    apply(ctx, p) {
      ctx.db.prepare('INSERT OR IGNORE INTO exchange_rates (id,rate,set_by,created_at) VALUES (?,?,?,?)').run(p.id, p.rate, ctx.user?.id, ctx.at);
      ctx.audit('rate.set', { rate: p.rate });
      return { rate: p.rate };
    },
  },

  'category.upsert': {
    prepare(ctx, input) {
      ctx.assert('product.write');
      if (!input.name) fail('VALIDATION', 'Nom de catégorie requis');
      const ex = ctx.db.prepare('SELECT id FROM categories WHERE id=? OR name=?').get(input.id || '', input.name);
      return { id: input.id || ex?.id || uuid(), name: String(input.name).trim(), options: input.options || {} };
    },
    apply(ctx, p) {
      ctx.db.prepare(`INSERT INTO categories (id,name,options_json) VALUES (?,?,?)
        ON CONFLICT(id) DO UPDATE SET name=excluded.name, options_json=excluded.options_json`).run(p.id, p.name, JSON.stringify(p.options));
      return { id: p.id };
    },
  },

  'supplier.upsert': {
    prepare(ctx, input) {
      ctx.assert('product.write');
      if (!input.name) fail('VALIDATION', 'Nom de fournisseur requis');
      const ex = ctx.db.prepare('SELECT id FROM suppliers WHERE id=? OR name=?').get(input.id || '', input.name);
      return { id: input.id || ex?.id || uuid(), name: String(input.name).trim(), phone: input.phone || null };
    },
    apply(ctx, p) {
      ctx.db.prepare(`INSERT INTO suppliers (id,name,phone) VALUES (?,?,?)
        ON CONFLICT(id) DO UPDATE SET name=excluded.name, phone=excluded.phone`).run(p.id, p.name, p.phone);
      return { id: p.id };
    },
  },

  'product.upsert': {
    prepare(ctx, input) {
      ctx.assert('product.write');
      return normalizeProduct(ctx, input);
    },
    apply(ctx, p) { return applyProduct(ctx, p); },
  },
};

export function normalizeProduct(ctx, input) {
  const existing = input.id ? ctx.db.prepare('SELECT * FROM products WHERE id=?').get(input.id) : null;
  const name = String(input.name ?? existing?.name ?? '').trim();
  const sku = String(input.sku ?? existing?.sku ?? '').trim();
  if (!name) fail('VALIDATION', 'Nom du produit requis');
  if (!sku) fail('VALIDATION', 'SKU requis');
  const dup = ctx.db.prepare('SELECT id FROM products WHERE sku=? AND id != ?').get(sku, input.id || '');
  if (dup) fail('VALIDATION', `SKU déjà utilisé : ${sku}`);
  const price = input.price !== undefined ? toMinor(input.price) : input.priceMinor ?? existing?.price_minor;
  if (price === undefined || price < 0) fail('VALIDATION', 'Prix de vente requis');
  let cost = input.cost !== undefined ? toMinor(input.cost) : input.costMinor ?? existing?.cost_minor ?? 0;
  // Seul le propriétaire voit et modifie les coûts.
  if (existing && !ctx.replicated && ctx.user && ctx.user.role !== 'owner') cost = existing.cost_minor;
  if (cost < 0) fail('VALIDATION', 'Coût invalide');
  const minStock = Number(input.minStock ?? existing?.min_stock ?? 0);
  if (!Number.isInteger(minStock) || minStock < 0) fail('VALIDATION', 'Stock minimum invalide');
  return {
    id: input.id || uuid(), name, sku,
    groupName: input.groupName ?? existing?.group_name ?? null,
    categoryId: input.categoryId ?? existing?.category_id ?? null,
    barcode: input.barcode ?? existing?.barcode ?? null,
    supplierId: input.supplierId ?? existing?.supplier_id ?? null,
    costMinor: cost, priceMinor: price,
    unit: input.unit ?? existing?.unit ?? 'unité', minStock,
    location: input.location ?? existing?.location ?? null,
    serialized: input.serialized !== undefined ? (input.serialized ? 1 : 0) : existing?.serialized ?? 0,
    attributes: input.attributes ?? (existing ? JSON.parse(existing.attributes_json) : {}),
    active: input.active !== undefined ? (input.active ? 1 : 0) : existing?.active ?? 1,
  };
}

export function applyProduct(ctx, p) {
  ctx.db.prepare(`INSERT INTO products (id,group_name,name,category_id,sku,barcode,supplier_id,cost_minor,price_minor,unit,min_stock,location,serialized,attributes_json,active,created_at,updated_at)
    VALUES (@id,@groupName,@name,@categoryId,@sku,@barcode,@supplierId,@costMinor,@priceMinor,@unit,@minStock,@location,@serialized,@attributes,@active,@at,@at)
    ON CONFLICT(id) DO UPDATE SET group_name=excluded.group_name,name=excluded.name,category_id=excluded.category_id,sku=excluded.sku,
      barcode=excluded.barcode,supplier_id=excluded.supplier_id,cost_minor=excluded.cost_minor,price_minor=excluded.price_minor,unit=excluded.unit,
      min_stock=excluded.min_stock,location=excluded.location,serialized=excluded.serialized,attributes_json=excluded.attributes_json,
      active=excluded.active,updated_at=excluded.updated_at`)
    .run({ ...p, attributes: JSON.stringify(p.attributes || {}), at: ctx.at });
  ctx.db.prepare('INSERT OR IGNORE INTO stock_levels (store_id,product_id,qty,updated_at) VALUES (?,?,0,?)').run(ctx.storeId, p.id, ctx.at);
  ctx.audit('product.upsert', { id: p.id, sku: p.sku, priceMinor: p.priceMinor });
  return { id: p.id };
}
