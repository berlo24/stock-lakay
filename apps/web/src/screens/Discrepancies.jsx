import React, { useState } from 'react';
import { api, fmtDate, money } from '../api.js';
import { useT, MOVE_LABEL } from '../i18n.js';
import { useApp, Field, ErrorBox, useLoad, Table, Modal } from '../ui.jsx';

const TYPE = { negative_stock: 'Stock négatif après synchronisation', serial_conflict: 'IMEI en conflit', cash_diff: 'Écart de caisse', sync_rejected: 'Opération synchronisée refusée', return_exceeds: 'Retour excédentaire' };

function Resolve({ line, onClose, onDone }) {
  const { t } = useT();
  const [decision, setDecision] = useState('accept');
  const [finalQty, setFinalQty] = useState(String(line.proposedFinalQty));
  const [note, setNote] = useState('');
  const [err, setErr] = useState(null);
  const submit = async () => {
    try { await api.op('count.resolve', { lineId: line.id, decision, finalQty: Number(finalQty), note }); onDone(); } catch (x) { setErr(x); }
  };
  return (
    <Modal title={`${line.product} · écart ${line.difference > 0 ? '+' : ''}${line.difference}`} onClose={onClose} wide>
      <div className="kv">
        <div><span>Compté</span><b>{line.counted_qty}</b></div>
        <div><span>Stock théorique au moment du comptage</span><b>{line.systemQtyRecomputed}</b></div>
        <div><span>Instantané vu par l'appareil</span><b>{line.snapshot_qty ?? '—'}</b></div>
        <div><span>Stock actuel</span><b>{line.currentQty}</b></div>
        <div><span>Compté par</span><b>{line.counted_by_name} · {line.device_id}</b></div>
        <div><span>Le</span><b>{fmtDate(line.counted_at)}</b></div>
      </div>
      <h3>Mouvements depuis le comptage</h3>
      <Table rows={line.movementsSinceCount} empty="Aucun" cols={[{ k: 'created_at', label: 'Date', render: (m) => fmtDate(m.created_at) }, { k: 'type', label: 'Type', render: (m) => MOVE_LABEL[m.type] || m.type }, { k: 'qty', label: 'Qté', num: true }, { k: 'user', label: 'Par' }, { k: 'device_id', label: 'Appareil' }]} />
      <div className="choices">
        <label className="check"><input type="radio" checked={decision === 'accept'} onChange={() => setDecision('accept')} />{t('accept')} → stock final <b>{line.proposedFinalQty}</b> (ventes depuis le comptage conservées)</label>
        <label className="check"><input type="radio" checked={decision === 'reject'} onChange={() => setDecision('reject')} />{t('reject')} → <b>{line.currentQty}</b></label>
        <label className="check"><input type="radio" checked={decision === 'custom'} onChange={() => setDecision('custom')} />{t('custom')} <input type="number" min="0" value={finalQty} onChange={(e) => setFinalQty(e.target.value)} disabled={decision !== 'custom'} /></label>
      </div>
      <Field label="Commentaire"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <ErrorBox error={err} />
      <button className="btn primary big" onClick={submit}>Valider la décision</button>
    </Modal>
  );
}

export default function Discrepancies() {
  const { t } = useT();
  const app = useApp();
  const [all, setAll] = useState(false);
  const { data, reload } = useLoad(() => api.get(`/api/discrepancies${all ? '?all=1' : ''}`), [all]);
  const [sel, setSel] = useState(null);
  const [res, setRes] = useState({});
  const resolveOther = async (id) => { try { await api.op('discrepancy.resolve', { id, resolution: res[id] }); reload(); } catch (x) { app.notify(x.message, 'error'); } };
  return (
    <div className="stack">
      <div className="row gap"><h2>{t('discrepancies')}</h2><label className="check"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />Afficher l'historique résolu</label></div>
      <h3>Comptages d'inventaire</h3>
      <Table rows={data?.counts || []} empty="Aucun écart de comptage" onRow={(r) => r.status === 'pending' && setSel(r)} cols={[
        { k: 'product', label: t('product') }, { k: 'counted_at', label: 'Compté le', render: (r) => fmtDate(r.counted_at) }, { k: 'counted_by_name', label: 'Par' },
        { k: 'counted_qty', label: 'Compté', num: true }, { k: 'systemQtyRecomputed', label: 'Théorique', num: true },
        { k: 'difference', label: t('difference'), num: true, render: (r) => <b className={r.difference ? 'neg' : ''}>{r.difference > 0 ? '+' : ''}{r.difference}</b> },
        { k: 'currentQty', label: 'Actuel', num: true }, { k: 'status', label: 'Statut', render: (r) => (r.status === 'pending' ? <span className="badge pending">À résoudre</span> : <span className="badge completed">{r.resolution} · {r.resolved_by_name}</span>) },
      ]} />
      <h3>Autres anomalies</h3>
      {(data?.others || []).length === 0 && <div className="muted">Aucune</div>}
      {(data?.others || []).map((d) => (
        <div key={d.id} className="card">
          <b>{TYPE[d.type] || d.type}</b> · {fmtDate(d.created_at)} {d.product && `· ${d.product}`}
          <pre className="small">{d.type === 'cash_diff' ? Object.entries(d.detail.diff).map(([c, v]) => `${c} : attendu ${money(d.detail.expected[c], c)}, compté ${money(d.detail.counted[c], c)}, écart ${money(v, c)}`).join('\n') : JSON.stringify(d.detail, null, 1)}</pre>
          {d.status === 'open' ? (
            <div className="row gap"><input placeholder="Résolution / explication" value={res[d.id] || ''} onChange={(e) => setRes({ ...res, [d.id]: e.target.value })} /><button className="btn" onClick={() => resolveOther(d.id)}>Marquer résolu</button></div>
          ) : <div className="muted">Résolu : {d.resolution}</div>}
        </div>
      ))}
      {sel && <Resolve line={sel} onClose={() => setSel(null)} onDone={() => { setSel(null); reload(); app.notify('Écart résolu, historique conservé'); }} />}
    </div>
  );
}
