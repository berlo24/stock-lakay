import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store, seedDemo, hubReceive, hubSince } from '../src/index.js';

/** Horloge partagée, strictement croissante (1 s par lecture). */
export function makeClock(start = '2026-12-15T13:00:00.000Z') {
  let t = Date.parse(start);
  const clock = () => new Date((t += 1000)).toISOString();
  clock.advance = (sec) => { t += sec * 1000; };
  return clock;
}

export function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'sl-test-')); }

export function makeNetwork({ dir = tmpDir(), seed = true } = {}) {
  const clock = makeClock();
  const net = { online: true, dropAcks: false, clock, dir };
  const hub = new Store({ path: path.join(dir, 'hub.db'), deviceId: 'hub', mode: 'hub', deviceCode: 'HUB', clock });
  const regOpts = { path: path.join(dir, 'caisse.db'), deviceId: 'caisse-principale', mode: 'register', deviceCode: 'C1', clock, isOnline: () => net.online };
  let register = new Store(regOpts);
  if (seed) { seedDemo(hub); seedDemo(register); }
  net.hub = hub;
  Object.defineProperty(net, 'register', { get: () => register });
  net.restartRegister = () => { register.close(); register = new Store(regOpts); return register; };
  net.pushCalls = 0;
  net.transport = {
    push: async (ops) => {
      if (!net.online) throw new Error('réseau indisponible');
      net.pushCalls++;
      const res = hubReceive(hub, ops);
      if (net.dropAcks) { net.dropAcks = false; throw new Error('connexion coupée avant la réponse'); }
      return res;
    },
    pull: async (since) => {
      if (!net.online) throw new Error('réseau indisponible');
      return hubSince(hub, since, 'caisse-principale');
    },
  };
  return net;
}

const PINS = { proprietaire: '1111', responsable: '2222', caissier: '3333', caissier2: '4444' };
export const login = (store, username) => store.userFromToken(store.login(username, PINS[username]).token);

export const qty = (store, productId) => store.db.prepare('SELECT qty FROM stock_levels WHERE product_id=?').get(productId)?.qty ?? 0;
export const movementsFor = (store, opId) => store.db.prepare('SELECT * FROM stock_movements WHERE op_id=?').all(opId);
