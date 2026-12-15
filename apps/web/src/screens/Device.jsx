import React, { useState } from 'react';
import { api, config, queue, snapshot, fmtDate } from '../api.js';
import { useT } from '../i18n.js';
import { useApp, Field, ErrorBox } from '../ui.jsx';

/** Réglages propres à l'appareil : adresse du service de synchronisation (mobile), identifiant d'appareil, file hors ligne. */
export default function Device({ standalone, onDone }) {
  const { t } = useT();
  const app = useApp();
  const [url, setUrl] = useState(config.baseUrl);
  const [dev, setDev] = useState(config.deviceId);
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState(null);
  const test = async () => {
    setErr(null); setMsg(null);
    const old = config.baseUrl;
    config.baseUrl = url;
    try {
      const s = await api.get('/api/status');
      setMsg(`Connecté à « ${s.storeName} » (${s.mode === 'hub' ? 'service de synchronisation' : 'caisse'})`);
      if (dev) config.deviceId = dev;
      onDone?.();
    } catch (e) { config.baseUrl = old; setErr(e); }
  };
  const q = queue.list();
  const snap = snapshot.get();
  const rejected = JSON.parse(localStorage.getItem('sl.rejected') || '[]');
  return (
    <div className={standalone ? 'card login' : 'stack'}>
      <h2>{t('device')}</h2>
      <Field label="Adresse du service de synchronisation" hint="Ex. http://192.168.1.10:4000 (réseau local du magasin). Laisser vide sur la caisse Windows.">
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://192.168.1.10:4000" inputMode="url" autoCapitalize="none" />
      </Field>
      <Field label="Identifiant de cet appareil" hint="Unique par appareil. La caisse autorisée hors ligne est désignée dans les paramètres.">
        <input value={dev} onChange={(e) => setDev(e.target.value)} placeholder="mobile-01" />
      </Field>
      <button className="btn primary big" onClick={test}>Tester et enregistrer</button>
      {msg && <div className="alert ok">{msg}</div>}
      <ErrorBox error={err} />
      {!standalone && (
        <>
          <h3>File hors ligne : {q.length} opération(s)</h3>
          {q.map((x) => <div key={x.opId} className="muted">{fmtDate(x.createdAt)} · {x.type} · {x.opId.slice(0, 8)}</div>)}
          {q.length > 0 && <button className="btn" onClick={async () => { await queue.flush(); app.refreshStatus(); }}>Envoyer maintenant</button>}
          {rejected.length > 0 && <><h3>Refusées par le serveur</h3>{rejected.map((x) => <div key={x.opId} className="alert error">{x.type} : {x.error}</div>)}</>}
          <p className="muted">Instantané de stock : {snap ? fmtDate(snap.generatedAt) : 'aucun'}</p>
          <p className="muted">Appareil : {app.status?.deviceId} · Caisse autorisée hors ligne : {app.status?.offlineSaleDeviceId}</p>
        </>
      )}
    </div>
  );
}
