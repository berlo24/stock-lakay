#!/usr/bin/env node
// Lancement en ligne de commande :
//   node apps/server/src/main.js --mode hub --port 4000
//   node apps/server/src/main.js --mode register --port 4100 --hub http://192.168.1.10:4000
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, arr) => {
  if (a.startsWith('--')) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : 'true']);
  return acc;
}, []));
const env = process.env;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const mode = args.mode || env.SL_MODE || 'hub';
const app = createApp({
  mode,
  dataDir: args.data || env.SL_DATA_DIR || path.join(root, 'data', mode),
  deviceId: args['device-id'] || env.SL_DEVICE_ID || (mode === 'hub' ? 'hub' : 'caisse-principale'),
  deviceCode: args['device-code'] || env.SL_DEVICE_CODE || (mode === 'hub' ? 'HUB' : 'C1'),
  hubUrl: args.hub || env.SL_HUB_URL,
  syncKey: args['sync-key'] || env.SL_SYNC_KEY,
  webDir: args.web || env.SL_WEB_DIR || path.join(root, 'apps/web/dist'),
  seed: (args.seed || env.SL_SEED || 'true') !== 'false',
});
const port = Number(args.port || env.PORT || (mode === 'hub' ? 4000 : 4100));
const host = args.host || env.SL_HOST || (mode === 'hub' ? '0.0.0.0' : '127.0.0.1');
app.listen(port, host).then((p) => {
  console.log(`Stock Lakay ${mode === 'hub' ? 'service de synchronisation' : 'caisse'} : http://${host}:${p}  (appareil ${app.store.deviceId})`);
  if (!args['sync-key'] && !env.SL_SYNC_KEY) console.log('ATTENTION : clé de synchronisation de démo utilisée. Définissez SL_SYNC_KEY en production.');
  app.startSyncLoop();
});
const stop = () => app.close().then(() => process.exit(0));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
