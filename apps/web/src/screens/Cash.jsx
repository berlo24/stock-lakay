import React, { useState } from 'react';
import { api, money, fmtDate } from '../api.js';
import { useT, METHOD_LABEL } from '../i18n.js';
import { useApp, Field, ErrorBox, useLoad, Table } from '../ui.jsx';
import { OpenCash } from './Pos.jsx';

const elec = (obj) => Object.entries(obj || {}).map(([k, v]) => { const [m, c] = k.split(':'); return `${METHOD_LABEL[m] || m} : ${money(v, c)}`; });

export default function Cash() {
  const { t } = useT();
  const app = useApp();
  const cur = useLoad(() => api.get('/api/cash/current'), []);
  const hist = useLoad(() => (app.user.role !== 'cashier' ? api.get('/api/cash/sessions') : Promise.resolve([])), []);
  const [counted, setCounted] = useState({ HTG: '', USD: '' });
  const [note, setNote] = useState('');
  const [result, setResult] = useState(null);
  const [err, setErr] = useState(null);
  const s = cur.data;
  const close = async () => {
    setErr(null);
    try { const r = await api.op('cash.close', { sessionId: s.session.id, counted, note }); setResult(r); cur.reload(); hist.reload(); app.refreshStatus(); } catch (x) { setErr(x); }
  };
  return (
    <div className="stack">
      <h2>{t('cash')}</h2>
      {result && (
        <div className="card">
          <h3>Clôture enregistrée</h3>
          <Table rows={['HTG', 'USD'].map((c) => ({ c, e: result.expected[c], n: result.counted[c], d: result.diff[c] }))} cols={[{ k: 'c', label: t('currency') }, { k: 'e', label: t('expected'), num: true, render: (r) => money(r.e, r.c) }, { k: 'n', label: t('counted'), num: true, render: (r) => money(r.n, r.c) }, { k: 'd', label: t('difference'), num: true, render: (r) => <b className={r.d ? 'neg' : ''}>{money(r.d, r.c)}</b> }]} />
          <p>{t('electronic')} : {elec(result.electronic).join(' · ') || '—'}</p>
          {Object.values(result.diff).some((v) => v) && <div className="alert warn">Écart journalisé et visible par le responsable.</div>}
        </div>
      )}
      {!s && !cur.loading && <OpenCash onOpened={() => { setResult(null); cur.reload(); }} />}
      {s && (
        <div className="card stack">
          <p>Ouverte le {fmtDate(s.session.opened_at)} · {s.salesCount} vente(s) · {money(s.salesTotalMinor)} · {s.refundsCount} retour(s) {s.pendingSales ? `· ⚠ ${s.pendingSales} vente(s) en attente` : ''}</p>
          <Table rows={['HTG', 'USD'].map((c) => ({ c, o: s.opening[c] || 0, i: s.cashIn[c], out: s.cashOut[c], e: s.expected[c] }))} cols={[
            { k: 'c', label: t('currency') }, { k: 'o', label: t('openingFloat'), num: true, render: (r) => money(r.o, r.c) }, { k: 'i', label: 'Encaissé', num: true, render: (r) => money(r.i, r.c) },
            { k: 'out', label: 'Rendu / remboursé', num: true, render: (r) => money(r.out, r.c) }, { k: 'e', label: t('expected'), num: true, render: (r) => <b>{money(r.e, r.c)}</b> },
          ]} />
          <p><b>{t('electronic')}</b> (non comptés dans le tiroir) : {elec(s.electronic).join(' · ') || '—'}</p>
          {Object.keys(s.pendingElectronic).length > 0 && <p className="neg">En attente de confirmation : {elec(s.pendingElectronic).join(' · ')}</p>}
          <h3>{t('closeCash')}</h3>
          <div className="row gap wrap">
            <Field label={`${t('counted')} HTG`}><input inputMode="decimal" value={counted.HTG} onChange={(e) => setCounted({ ...counted, HTG: e.target.value })} /></Field>
            <Field label={`${t('counted')} USD`}><input inputMode="decimal" value={counted.USD} onChange={(e) => setCounted({ ...counted, USD: e.target.value })} /></Field>
            <Field label="Note"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          </div>
          <ErrorBox error={err} />
          <button className="btn primary big" disabled={counted.HTG === '' || counted.USD === ''} onClick={close}>{t('closeCash')}</button>
        </div>
      )}
      {app.user.role !== 'cashier' && (
        <>
          <h3>Historique des sessions</h3>
          <Table rows={hist.data || []} cols={[
            { k: 'opened_at', label: 'Ouverture', render: (r) => fmtDate(r.opened_at) }, { k: 'user', label: 'Caissier' }, { k: 'device_id', label: 'Appareil' }, { k: 'status', label: 'Statut' },
            { k: 'd', label: 'Écart HTG', num: true, render: (r) => (r.diff ? <b className={r.diff.HTG ? 'neg' : ''}>{money(r.diff.HTG)}</b> : '—') },
            { k: 'u', label: 'Écart USD', num: true, render: (r) => (r.diff ? <b className={r.diff.USD ? 'neg' : ''}>{money(r.diff.USD, 'USD')}</b> : '—') },
          ]} />
        </>
      )}
    </div>
  );
}
