// Sauvegarde locale chiffrée (AES-256-GCM, clé dérivée par scrypt) et restauration vérifiée.
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { assertCan } from './permissions.js';
import { fail } from './errors.js';

const MAGIC = Buffer.from('SLBK1\n');

/** Empreinte de contrôle d'une base : comptes, total de stock, total des ventes. */
export function fingerprint(db) {
  const n = (sql) => db.prepare(sql).get().v;
  return {
    schemaVersion: n('SELECT COALESCE(MAX(version),0) v FROM schema_migrations'),
    products: n('SELECT COUNT(*) v FROM products'),
    movements: n('SELECT COUNT(*) v FROM stock_movements'),
    sales: n("SELECT COUNT(*) v FROM sales WHERE status='completed'"),
    salesTotalMinor: n("SELECT COALESCE(SUM(total_minor),0) v FROM sales WHERE status='completed'"),
    returns: n('SELECT COUNT(*) v FROM returns'),
    stockUnits: n('SELECT COALESCE(SUM(qty),0) v FROM stock_levels'),
    movementUnits: n('SELECT COALESCE(SUM(qty),0) v FROM stock_movements'),
    ops: n('SELECT COUNT(*) v FROM ops'),
  };
}

function key(passphrase, salt) {
  if (!passphrase || String(passphrase).length < 8) fail('VALIDATION', 'La phrase de passe de sauvegarde doit contenir au moins 8 caractères');
  return scryptSync(String(passphrase), salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
}

export function createBackup(store, user, { passphrase, dir }) {
  assertCan(user, 'backup.create');
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(os.tmpdir(), `sl-backup-${randomBytes(6).toString('hex')}.db`);
  store.db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
  const plain = fs.readFileSync(tmp);
  fs.rmSync(tmp, { force: true });
  const manifest = {
    app: 'stock-lakay', createdAt: store.clock(), deviceId: store.deviceId, sha256: createHash('sha256').update(plain).digest('hex'),
    bytes: plain.length, fingerprint: fingerprint(store.db),
  };
  const header = Buffer.from(JSON.stringify(manifest));
  const salt = randomBytes(16), iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(passphrase, salt), iv);
  c.setAAD(header);
  const enc = Buffer.concat([c.update(plain), c.final()]);
  const len = Buffer.alloc(4); len.writeUInt32BE(header.length);
  const file = path.join(dir, `stock-lakay-${manifest.createdAt.replace(/[:.]/g, '-')}.slbk`);
  fs.writeFileSync(file, Buffer.concat([MAGIC, len, header, salt, iv, c.getAuthTag(), enc]));
  store.audit({ userId: user.id, action: 'backup.create', detail: { file: path.basename(file), fingerprint: manifest.fingerprint } });
  return { file, manifest };
}

export function readBackup(file, passphrase) {
  const buf = fs.readFileSync(file);
  if (!buf.subarray(0, MAGIC.length).equals(MAGIC)) fail('VALIDATION', "Ce fichier n'est pas une sauvegarde Stock Lakay");
  let o = MAGIC.length;
  const hl = buf.readUInt32BE(o); o += 4;
  const header = buf.subarray(o, o + hl); o += hl;
  const salt = buf.subarray(o, o + 16); o += 16;
  const iv = buf.subarray(o, o + 12); o += 12;
  const tag = buf.subarray(o, o + 16); o += 16;
  const d = createDecipheriv('aes-256-gcm', key(passphrase, salt), iv);
  d.setAAD(header); d.setAuthTag(tag);
  let plain;
  try { plain = Buffer.concat([d.update(buf.subarray(o)), d.final()]); } catch { fail('VALIDATION', 'Phrase de passe incorrecte ou sauvegarde altérée'); }
  const manifest = JSON.parse(header.toString());
  if (createHash('sha256').update(plain).digest('hex') !== manifest.sha256) fail('VALIDATION', 'Empreinte SHA-256 invalide : sauvegarde corrompue');
  return { manifest, plain };
}

/**
 * Restauration vérifiée : déchiffrement, contrôle SHA-256, PRAGMA integrity_check,
 * comparaison de l'empreinte métier, puis remplacement atomique de la base.
 */
export function restoreBackup(store, user, { file, passphrase }) {
  assertCan(user, 'backup.restore');
  if (store.path === ':memory:') fail('VALIDATION', 'Restauration impossible sur une base en mémoire');
  const { manifest, plain } = readBackup(file, passphrase);
  const tmp = `${store.path}.restore-${randomBytes(4).toString('hex')}`;
  fs.writeFileSync(tmp, plain);
  const check = new Database(tmp, { readonly: true });
  const integrity = check.pragma('integrity_check', { simple: true });
  const fp = fingerprint(check);
  check.close();
  const mismatch = Object.keys(manifest.fingerprint).filter((k) => manifest.fingerprint[k] !== fp[k]);
  if (integrity !== 'ok' || mismatch.length) {
    fs.rmSync(tmp, { force: true });
    fail('VALIDATION', `Vérification échouée (intégrité : ${integrity}, écarts : ${mismatch.join(', ') || 'aucun'})`);
  }
  // sauvegarde de sécurité de la base actuelle avant remplacement
  const safety = `${store.path}.before-restore-${Date.now()}`;
  store.db.exec(`VACUUM INTO '${safety.replace(/'/g, "''")}'`);
  store.close();
  for (const ext of ['-wal', '-shm']) fs.rmSync(store.path + ext, { force: true });
  fs.renameSync(tmp, store.path);
  store.open();
  const after = fingerprint(store.db);
  const ok = Object.keys(manifest.fingerprint).every((k) => manifest.fingerprint[k] === after[k]) && after.stockUnits === after.movementUnits;
  store.audit({ userId: user.id, action: 'backup.restore', detail: { file: path.basename(file), backupCreatedAt: manifest.createdAt, verified: ok, safetyCopy: path.basename(safety) } });
  return { verified: ok, integrity, manifest, restored: after, safetyCopy: safety };
}
