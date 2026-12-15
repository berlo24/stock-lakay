// Store : point d'entrée unique de la logique métier, partagé par la caisse Windows,
// le service de synchronisation et (via l'API) l'application Android.
//
// Toute modification passe par une « opération » identifiée par un UUID :
//   execute(user, type, input, { opId })  -> à l'origine : contrôle des droits + préparation + application
//   ingest(op)                             -> réplique : application seule d'une opération déjà préparée
// Une opération dont l'identifiant est déjà connu n'est jamais rejouée (idempotence).
import Database from 'better-sqlite3';
import { randomBytes } from 'node:crypto';
import { hashPin, verifyPin } from './auth.js';
export { hashPin, verifyPin };
import { migrate } from './migrations.js';
import { uuid } from './ids.js';
import { BusinessError, fail } from './errors.js';
import { assertCan, can } from './permissions.js';
import { HANDLERS } from './handlers/index.js';

export const DEFAULT_SETTINGS = {
  storeName: 'Haiti Pam Cellulaire (démo fictive)',
  storeAddress: '12, Rue Fictive, Pétion-Ville',
  storePhone: '+509 0000-0000',
  tax: { enabled: true, name: 'TCA', ratePct: '10', inclusive: true },
  cashierMaxDiscountPct: '5',
  managerMaxDiscountPct: '20',
  offlineSaleDeviceId: 'caisse-principale',
  receiptFooter: 'Mèsi! Merci de votre visite. Retour sous 7 jours avec le reçu.',
  defaultLanguage: 'fr',
  businessType: 'telephonie',
};

export class Store {
  /**
   * @param {object} o
   * @param {string} o.path chemin du fichier SQLite (':memory:' pour les tests)
   * @param {string} o.deviceId identifiant de l'appareil (ex. 'caisse-principale', 'hub')
   * @param {'hub'|'register'} o.mode
   * @param {string} [o.deviceCode] préfixe des numéros de reçu
   * @param {() => string} [o.clock] horloge injectable (ISO)
   * @param {() => boolean} [o.isOnline] état de connexion au service de synchronisation
   */
  constructor(o) {
    this.path = o.path;
    this.deviceId = o.deviceId;
    this.mode = o.mode || 'register';
    this.deviceCode = o.deviceCode || o.deviceId.slice(0, 3).toUpperCase();
    this.storeId = o.storeId || 'main';
    this.clock = o.clock || (() => new Date().toISOString());
    this.isOnline = o.isOnline || (() => this.mode === 'hub');
    this.open();
  }

  open() {
    this.db = new Database(this.path);
    if (this.path !== ':memory:') {
      this.db.pragma('journal_mode = WAL');
      this.db.pragma('synchronous = FULL');
    }
    this.db.pragma('foreign_keys = ON');
    migrate(this.db);
    const st = this.db.prepare("SELECT 1 FROM stores WHERE id = ?").get(this.storeId);
    if (!st) this.db.prepare('INSERT INTO stores (id, name, created_at) VALUES (?,?,?)').run(this.storeId, 'Magasin principal', this.clock());
  }

  close() { this.db?.close(); this.db = null; }

  // ---------- paramètres ----------
  settings() {
    const s = { ...DEFAULT_SETTINGS };
    for (const r of this.db.prepare('SELECT key, value FROM settings').all()) s[r.key] = JSON.parse(r.value);
    return s;
  }
  currentRate() {
    return this.db.prepare('SELECT rate, created_at, set_by FROM exchange_rates ORDER BY created_at DESC, rowid DESC LIMIT 1').get() || null;
  }
  meta(key, value) {
    if (value === undefined) return this.db.prepare('SELECT value FROM meta WHERE key=?').get(key)?.value ?? null;
    this.db.prepare('INSERT INTO meta (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value));
  }
  syncState(key, value) {
    if (value === undefined) return this.db.prepare('SELECT value FROM sync_state WHERE key=?').get(key)?.value ?? null;
    this.db.prepare('INSERT INTO sync_state (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value));
  }

  // ---------- authentification (locale, fonctionne hors ligne) ----------
  login(username, pin) {
    const u = this.db.prepare('SELECT * FROM users WHERE username = ?').get(String(username || '').trim().toLowerCase());
    if (!u || !u.active || !verifyPin(pin, u.pin_hash)) {
      this.audit({ action: 'auth.failed', detail: { username } });
      fail('UNAUTHENTICATED', 'Identifiant ou code PIN incorrect');
    }
    const token = randomBytes(24).toString('hex');
    const now = this.clock();
    const exp = new Date(Date.parse(now) + 12 * 3600e3).toISOString();
    this.db.prepare('INSERT INTO auth_sessions (token,user_id,created_at,expires_at) VALUES (?,?,?,?)').run(token, u.id, now, exp);
    this.audit({ userId: u.id, action: 'auth.login', detail: {} });
    return { token, user: this.publicUser(u) };
  }
  userFromToken(token) {
    if (!token) return null;
    const r = this.db.prepare('SELECT u.* , s.expires_at FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?').get(token);
    if (!r || r.expires_at < this.clock() || !r.active) return null;
    return r;
  }
  logout(token) { this.db.prepare('DELETE FROM auth_sessions WHERE token=?').run(token); }
  /** Vérifie les identifiants d'un responsable qui autorise une action (remise, retour). */
  verifyApprover(approver, perm) {
    if (!approver?.username) return null;
    const u = this.db.prepare('SELECT * FROM users WHERE username=?').get(String(approver.username).toLowerCase());
    if (!u || !u.active || !verifyPin(approver.pin, u.pin_hash)) fail('FORBIDDEN', 'Autorisation du responsable refusée (identifiants invalides)');
    if (!can(u, perm)) fail('FORBIDDEN', "Cette personne n'a pas le droit d'autoriser cette action");
    return u;
  }
  publicUser(u) { return u && { id: u.id, username: u.username, displayName: u.display_name, role: u.role, active: !!u.active }; }
  getUser(id) { return this.db.prepare('SELECT * FROM users WHERE id=?').get(id); }

  audit({ userId = null, action, detail = {}, opId = null, at }) {
    this.db.prepare('INSERT INTO audit_log (at,user_id,device_id,op_id,action,detail_json) VALUES (?,?,?,?,?,?)')
      .run(at || this.clock(), userId, this.deviceId, opId, action, JSON.stringify(detail));
  }

  // ---------- opérations ----------
  _ctx({ user, at, opId, deviceId, replicated }) {
    const store = this;
    const db = this.db;
    const ctx = {
      store, db, user, at, opId, deviceId, replicated, storeId: this.storeId,
      settings: this.settings(),
      assert(perm) { if (!replicated) assertCan(user, perm); },
      audit(action, detail) { store.audit({ userId: user?.id, action, detail, opId, at }); },
      discrepancy(type, productId, refId, detail) {
        const id = uuid();
        db.prepare('INSERT INTO discrepancies (id,type,product_id,ref_id,detail_json,status,created_at) VALUES (?,?,?,?,?,?,?)')
          .run(id, type, productId, refId, JSON.stringify(detail), 'open', at);
        return id;
      },
      qty(productId) {
        return db.prepare('SELECT qty FROM stock_levels WHERE store_id=? AND product_id=?').get(store.storeId, productId)?.qty ?? 0;
      },
      /** Mouvement de stock : met à jour le niveau et conserve date, motif, utilisateur. */
      move({ productId, type, qty, unitCost = null, reason = null, refType = null, refId = null, serials = null, id }) {
        const before = ctx.qty(productId);
        const after = before + qty;
        if (after < 0) {
          if (!replicated) {
            const p = db.prepare('SELECT name FROM products WHERE id=?').get(productId);
            fail('NEGATIVE_STOCK', `Stock insuffisant pour « ${p?.name || productId} » : disponible ${before}, demandé ${-qty}`, { productId, available: before, requested: -qty });
          }
          ctx.discrepancy('negative_stock', productId, refId, { before, qty, after, refType, note: 'Opération synchronisée appliquée malgré un stock insuffisant' });
        }
        db.prepare(`INSERT INTO stock_levels (store_id,product_id,qty,updated_at) VALUES (?,?,?,?)
          ON CONFLICT(store_id,product_id) DO UPDATE SET qty = qty + excluded.qty, updated_at = excluded.updated_at`)
          .run(store.storeId, productId, qty, at);
        const mid = id || `${opId}:${productId}:${type}:${refId || ''}:${ctx._mc = (ctx._mc || 0) + 1}`;
        db.prepare(`INSERT INTO stock_movements (id,op_id,store_id,product_id,type,qty,unit_cost_minor,reason,ref_type,ref_id,serials_json,user_id,device_id,created_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .run(mid, opId, store.storeId, productId, type, qty, unitCost, reason, refType, refId, serials ? JSON.stringify(serials) : null, user?.id || null, deviceId, at);
        return mid;
      },
    };
    return ctx;
  }

  getOp(id) { return this.db.prepare('SELECT * FROM ops WHERE id=?').get(id); }

  /** Exécute une opération à l'origine. Idempotent sur opId. */
  execute(user, type, input = {}, { opId, deviceId, at } = {}) {
    const h = HANDLERS[type];
    if (!h) fail('VALIDATION', `Opération inconnue : ${type}`);
    if (!user) fail('UNAUTHENTICATED', 'Connexion requise');
    const id = opId || uuid();
    const run = this.db.transaction(() => {
      const existing = this.getOp(id);
      if (existing) return { ...JSON.parse(existing.result || '{}'), duplicate: true, opId: id };
      const when = at || this.clock();
      const dev = deviceId || this.deviceId;
      const ctx = this._ctx({ user, at: when, opId: id, deviceId: dev, replicated: false });
      const payload = h.prepare ? h.prepare(ctx, input) : input;
      const result = h.apply(ctx, payload) || {};
      this.db.prepare('INSERT INTO ops (id,type,payload,user_id,device_id,created_at,received_at,pushed,result) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(id, type, JSON.stringify(payload), user.id, dev, when, this.clock(), this.mode === 'hub' ? 1 : 0, JSON.stringify(result));
      return { ...result, opId: id };
    });
    return run.immediate();
  }

  /** Applique une opération venant d'un autre nœud. Retourne { applied } ou { duplicate }. */
  ingest(op) {
    const h = HANDLERS[op.type];
    if (!h) fail('VALIDATION', `Opération inconnue : ${op.type}`);
    const run = this.db.transaction(() => {
      if (this.getOp(op.id)) return { id: op.id, duplicate: true };
      const payload = typeof op.payload === 'string' ? JSON.parse(op.payload) : op.payload;
      const user = op.user_id ? this.getUser(op.user_id) : null;
      const ctx = this._ctx({ user: user || { id: op.user_id }, at: op.created_at, opId: op.id, deviceId: op.device_id, replicated: true });
      let result;
      try {
        result = h.apply(ctx, payload) || {};
      } catch (e) {
        if (!(e instanceof BusinessError)) throw e;
        // Une opération déjà validée ailleurs n'est jamais perdue : on la journalise comme écart.
        ctx.discrepancy('sync_rejected', null, op.id, { type: op.type, error: e.message, code: e.code });
        result = { rejected: e.message };
      }
      this.db.prepare('INSERT INTO ops (id,type,payload,user_id,device_id,created_at,received_at,pushed,result) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(op.id, op.type, JSON.stringify(payload), op.user_id, op.device_id, op.created_at, this.clock(), 1, JSON.stringify(result));
      return { id: op.id, applied: true, result };
    });
    return run.immediate();
  }

  pendingOps(limit = 200) {
    return this.db.prepare('SELECT id,type,payload,user_id,device_id,created_at FROM ops WHERE pushed=0 ORDER BY seq LIMIT ?').all(limit)
      .map((o) => ({ ...o, payload: JSON.parse(o.payload) }));
  }
  pendingCount() { return this.db.prepare('SELECT COUNT(*) n FROM ops WHERE pushed=0').get().n; }
  markPushed(ids) {
    const st = this.db.prepare('UPDATE ops SET pushed=1 WHERE id=?');
    this.db.transaction(() => ids.forEach((i) => st.run(i)))();
  }
  opsSince(seq, excludeDevice, limit = 500) {
    return this.db.prepare('SELECT seq,id,type,payload,user_id,device_id,created_at FROM ops WHERE seq > ? AND device_id != ? ORDER BY seq LIMIT ?')
      .all(seq, excludeDevice || '', limit).map((o) => ({ ...o, payload: JSON.parse(o.payload) }));
  }
  lastSeq() { return this.db.prepare('SELECT COALESCE(MAX(seq),0) s FROM ops').get().s; }

  nextReceiptNo(prefix) {
    const key = `receipt_counter_${prefix}`;
    const n = Number(this.meta(key) || 0) + 1;
    this.meta(key, n);
    return `${prefix}-${this.deviceCode}-${String(n).padStart(6, '0')}`;
  }
}
