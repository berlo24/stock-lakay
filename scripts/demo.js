// Lance une démonstration complète sur un seul PC : service de synchronisation (4000) + caisse principale (4100).
import { spawn } from 'node:child_process';
const run = (args) => spawn(process.execPath, ['apps/server/src/main.js', ...args], { stdio: 'inherit', env: { ...process.env, SL_SYNC_KEY: process.env.SL_SYNC_KEY || 'demo-sync-key' } });
const hub = run(['--mode', 'hub', '--port', '4000']);
setTimeout(() => {
  const reg = run(['--mode', 'register', '--port', '4100', '--hub', 'http://127.0.0.1:4000']);
  console.log('\nCaisse : http://127.0.0.1:4100   ·   Mobile / hub : http://<IP-du-PC>:4000\nComptes : proprietaire/1111, responsable/2222, caissier/3333, caissier2/4444\n');
  const stop = () => { reg.kill(); hub.kill(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}, 1200);
