// Moteur de synchronisation, indépendant du transport (HTTP en production, appel direct en test).
//
// Pousser : envoie les opérations locales non synchronisées dans l'ordre ; le hub répond pour chaque
//           identifiant « applied » ou « duplicate ». Dans les deux cas l'opération est marquée envoyée :
//           un renvoi après coupure ne crée jamais de second mouvement.
// Tirer   : récupère les opérations des autres appareils depuis le dernier curseur et les applique (idempotent).

/** Côté hub : réception d'un lot d'opérations. */
export function hubReceive(hub, ops) {
  return ops.map((op) => {
    const r = hub.ingest(op);
    return { id: op.id, status: r.duplicate ? 'duplicate' : 'applied', rejected: r.result?.rejected };
  });
}

/** Côté hub : opérations à envoyer à un appareil. */
export function hubSince(hub, since, deviceId, limit = 500) {
  const ops = hub.opsSince(Number(since) || 0, deviceId, limit);
  return { ops, lastSeq: ops.length ? ops[ops.length - 1].seq : Number(since) || 0, hubLastSeq: hub.lastSeq() };
}

/**
 * Côté caisse : un cycle complet.
 * @param {import('./store.js').Store} store
 * @param {{push:(ops)=>Promise<Array>, pull:(since:number)=>Promise<{ops:Array,lastSeq:number,hubLastSeq:number}>}} transport
 */
export async function syncOnce(store, transport) {
  const report = { pushed: 0, duplicates: 0, pulled: 0, rejected: [] };
  for (;;) {
    const batch = store.pendingOps(100);
    if (!batch.length) break;
    const res = await transport.push(batch);
    const acked = res.filter((r) => r.status === 'applied' || r.status === 'duplicate');
    store.markPushed(acked.map((r) => r.id));
    report.pushed += res.filter((r) => r.status === 'applied').length;
    report.duplicates += res.filter((r) => r.status === 'duplicate').length;
    report.rejected.push(...res.filter((r) => r.rejected));
    if (acked.length < batch.length) break;
  }
  for (;;) {
    const since = Number(store.syncState('pull_cursor') || 0);
    const { ops, lastSeq, hubLastSeq } = await transport.pull(since);
    for (const op of ops) {
      const r = store.ingest(op);
      if (r.applied) report.pulled++;
    }
    store.syncState('pull_cursor', lastSeq);
    if (!ops.length || lastSeq >= hubLastSeq) break;
  }
  store.syncState('last_sync_at', store.clock());
  return report;
}
