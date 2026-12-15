import React, { useEffect, useRef, useState } from 'react';
import { queue, snapshot, fmtDate } from '../api.js';
import { useT } from '../i18n.js';
import { useApp, Field, ErrorBox, CameraScan } from '../ui.jsx';

/**
 * Comptage physique. Fonctionne hors ligne : l'instantané de stock est mis en cache et chaque comptage
 * est mis en file avec son identifiant d'opération, puis envoyé dès que le service est joignable.
 * Un comptage ne modifie jamais le stock : il crée un écart que le responsable valide.
 */
export default function Inventory() {
  const { t } = useT();
  const app = useApp();
  const [snap, setSnap] = useState(snapshot.get());
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(null);
  const [counted, setCounted] = useState('');
  const [log, setLog] = useState([]);
  const [err, setErr] = useState(null);
  const qtyRef = useRef();
  useEffect(() => { if (app.reachable) snapshot.refresh().then(setSnap).catch(() => {}); }, [app.reachable]);

  const products = snap?.products || [];
  const matches = q ? products.filter((p) => `${p.name} ${p.sku} ${p.barcode || ''}`.toLowerCase().includes(q.toLowerCase())).slice(0, 30) : [];
  const pick = (p) => { setSel(p); setQ(''); setCounted(''); setTimeout(() => qtyRef.current?.focus(), 0); };
  const onScan = (e) => {
    e.preventDefault();
    const code = q.trim();
    const p = products.find((x) => x.barcode === code || x.sku === code) || products.find((x) => x.id === snap?.serials?.find((s) => s.serial === code)?.product_id);
    if (p) pick(p); else if (matches.length === 1) pick(matches[0]);
  };
  const save = async (e) => {
    e.preventDefault();
    setErr(null);
    const n = Number(counted);
    if (!Number.isInteger(n) || n < 0) { setErr(new Error('Quantité invalide')); return; }
    const item = queue.add('count.record', { productId: sel.id, countedQty: n, snapshotQty: sel.qty, snapshotAt: snap?.generatedAt, countedAt: new Date().toISOString() });
    setLog((l) => [{ ...item, name: sel.name, n, expected: sel.qty }, ...l]);
    setSel(null); setCounted('');
    const res = await queue.flush();
    const mine = res.find((r) => r.item.opId === item.opId);
    if (mine && !mine.ok) setErr(new Error(mine.error));
    app.notify(mine?.ok ? 'Comptage envoyé au responsable' : t('queued'), mine?.ok ? 'ok' : 'warn');
    app.refreshStatus();
  };
  const pendingIds = new Set(queue.list().map((x) => x.opId));
  return (
    <div className="stack narrow-wide">
      <h2>{t('inventory')}</h2>
      <div className={`alert ${app.reachable ? 'ok' : 'warn'}`}>
        {app.reachable ? t('online') : t('offline')} · {t('stockAsOf')} {snap ? fmtDate(snap.generatedAt) : '— (connectez-vous une première fois)'}
      </div>
      {!sel && (
        <form onSubmit={onScan} className="row gap">
          <input className="search" autoFocus placeholder={t('search')} value={q} onChange={(e) => setQ(e.target.value)} />
          <CameraScan onCode={(c) => { const p = products.find((x) => x.barcode === c || x.sku === c) || products.find((x) => x.id === snap?.serials?.find((s) => s.serial === c)?.product_id); if (p) pick(p); else setQ(c); }} />
        </form>
      )}
      {!sel && matches.map((p) => (
        <button key={p.id} className="list-item" onClick={() => pick(p)}><b>{p.name}</b><span>{p.sku} · {p.location || ''}</span></button>
      ))}
      {sel && (
        <form className="card stack" onSubmit={save}>
          <h3>{sel.name}</h3>
          <p className="muted">{sel.sku} · {sel.location || '—'} · stock enregistré au {fmtDate(snap?.generatedAt)} : {sel.qty}</p>
          <Field label={t('countedQty')}><input ref={qtyRef} className="huge-input" type="number" inputMode="numeric" min="0" value={counted} onChange={(e) => setCounted(e.target.value)} /></Field>
          <div className="row gap">
            <button className="btn primary huge" disabled={counted === ''}>{t('save')}</button>
            <button type="button" className="btn big" onClick={() => setSel(null)}>{t('cancel')}</button>
          </div>
        </form>
      )}
      <ErrorBox error={err} />
      {log.length > 0 && <h3>Comptages de cette session</h3>}
      {log.map((l) => (
        <div key={l.opId} className="list-item static">
          <b>{l.name}</b><span>compté {l.n} (enregistré {l.expected}) · {pendingIds.has(l.opId) ? '⏳ en attente d’envoi' : '✓ envoyé'}</span>
        </div>
      ))}
    </div>
  );
}
