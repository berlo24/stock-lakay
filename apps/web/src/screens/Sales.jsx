import React, { useState } from 'react';
import { api, money, fmtDate, uuid } from '../api.js';
import { useT, METHOD_LABEL } from '../i18n.js';
import { useApp, Modal, Field, ErrorBox, useLoad, Table } from '../ui.jsx';
import Receipt from './Receipt.jsx';

const STATUS = { completed: 'Finalisée', pending: 'En attente', cancelled: 'Annulée' };

function ReturnForm({ sale, onDone, onClose }) {
  const { t } = useT();
  const app = useApp();
  const needsApproval = app.user?.role === 'cashier';
  const [rows, setRows] = useState(sale.lines.map((l) => ({ id: l.id, qty: 0, resellable: true, serials: [] })));
  const [method, setMethod] = useState('cash');
  const [currency, setCurrency] = useState('HTG');
  const [reason, setReason] = useState('');
  const [ap, setAp] = useState({ username: '', pin: '' });
  const [err, setErr] = useState(null);
  const [opId] = useState(uuid());
  const upd = (i, k, v) => setRows((r) => r.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const submit = async () => {
    setErr(null);
    try {
      const lines = rows.map((r, i) => ({ saleLineId: r.id, qty: sale.lines[i].serials.length ? r.serials.length : Number(r.qty), resellable: r.resellable, serials: r.serials })).filter((l) => l.qty > 0);
      const res = await api.op('return.create', { saleId: sale.id, lines, refundMethod: method, refundCurrency: currency, reason, approver: needsApproval ? ap : undefined }, opId);
      onDone(res);
    } catch (x) { setErr(x); }
  };
  return (
    <Modal title={`${t('returnItems')} · ${sale.receipt_no}`} onClose={onClose} wide>
      {sale.lines.map((l, i) => {
        const max = l.qty - l.returnedQty;
        return (
          <div key={l.id} className="ret-line">
            <div><strong>{l.name}</strong><small> vendu {l.qty}, déjà retourné {l.returnedQty}</small></div>
            {l.serials.length ? (
              <div className="chips">{l.serials.map((s) => <button key={s} className={`chip ${rows[i].serials.includes(s) ? 'on' : ''}`} onClick={() => upd(i, 'serials', rows[i].serials.includes(s) ? rows[i].serials.filter((x) => x !== s) : [...rows[i].serials, s])}>{s}</button>)}</div>
            ) : (
              <input type="number" min="0" max={max} value={rows[i].qty} onChange={(e) => upd(i, 'qty', e.target.value)} disabled={max <= 0} />
            )}
            <label className="check"><input type="checkbox" checked={rows[i].resellable} onChange={(e) => upd(i, 'resellable', e.target.checked)} />{t('resellable')}</label>
          </div>
        );
      })}
      <div className="row gap wrap">
        <Field label="Remboursement"><select value={method} onChange={(e) => setMethod(e.target.value)}>{Object.entries(METHOD_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label={t('currency')}><select value={currency} onChange={(e) => setCurrency(e.target.value)}><option>HTG</option><option>USD</option></select></Field>
        <Field label={t('reason')}><input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </div>
      {needsApproval && (
        <div className="row gap">
          <Field label={t('approverUser')}><input value={ap.username} onChange={(e) => setAp({ ...ap, username: e.target.value })} autoCapitalize="none" /></Field>
          <Field label={t('pin')}><input type="password" inputMode="numeric" value={ap.pin} onChange={(e) => setAp({ ...ap, pin: e.target.value })} /></Field>
        </div>
      )}
      <ErrorBox error={err} />
      <button className="btn primary big" onClick={submit}>{t('returnItems')}</button>
    </Modal>
  );
}

function SaleDetail({ id, onClose, onChanged }) {
  const { t } = useT();
  const { data: s, reload, error } = useLoad(() => api.get(`/api/sales/${id}`), [id]);
  const [show, setShow] = useState(null);
  const [err, setErr] = useState(null);
  if (error) return <Modal title="Vente" onClose={onClose}><ErrorBox error={error} /></Modal>;
  if (!s) return null;
  const act = async (type, input) => { setErr(null); try { await api.op(type, input); reload(); onChanged(); } catch (x) { setErr(x); } };
  return (
    <Modal title={`${t('receipt')} ${s.receipt_no}`} onClose={onClose} wide>
      <p>{fmtDate(s.created_at)} · {s.cashier} · {s.device_id} · <b>{STATUS[s.status]}</b></p>
      <Table cols={[{ k: 'name', label: t('product') }, { k: 'qty', label: t('qty'), num: true }, { k: 'returnedQty', label: 'Retourné', num: true }, { k: 't', label: t('total'), num: true, render: (l) => money(l.line_total_minor) }, { k: 's', label: 'IMEI', render: (l) => l.serials.join(', ') }]} rows={s.lines} />
      <h3>{t('payments')}</h3>
      <Table cols={[{ k: 'kind', label: '' }, { k: 'method', label: t('method'), render: (p) => METHOD_LABEL[p.method] }, { k: 'a', label: t('amount'), num: true, render: (p) => `${p.direction === 'out' ? '-' : ''}${money(p.amount_minor, p.currency)}` }, { k: 'rate', label: t('rate') }, { k: 'status', label: '' }, { k: 'reference', label: 'Réf.' }]} rows={s.payments} />
      {s.returns.length > 0 && <><h3>Retours</h3>{s.returns.map((r) => <div key={r.id}><button className="link" onClick={() => setShow({ kind: 'returns', id: r.id })}>{r.receipt_no}</button> · {money(r.refund_htg_minor)} · {fmtDate(r.created_at)}</div>)}</>}
      <ErrorBox error={err} />
      <div className="row gap wrap">
        <button className="btn big" onClick={() => setShow({ kind: 'sales', id: s.id })}>🖨️ {t('receipt')}</button>
        {s.status === 'pending' && <button className="btn primary big" onClick={() => act('sale.confirmPayment', { saleId: s.id })}>{t('confirmPayment')}</button>}
        {s.status === 'pending' && <button className="btn big" onClick={() => act('sale.cancelPending', { saleId: s.id, reason: 'Paiement non confirmé' })}>{t('cancel')}</button>}
        {s.status === 'completed' && <button className="btn big" onClick={() => setShow({ kind: 'return' })}>↩️ {t('returnItems')}</button>}
      </div>
      {show?.kind === 'return' && <ReturnForm sale={s} onClose={() => setShow(null)} onDone={(r) => { reload(); onChanged(); setShow({ kind: 'returns', id: r.id }); }} />}
      {show && show.kind !== 'return' && <Receipt kind={show.kind} id={show.id} onClose={() => setShow(null)} />}
    </Modal>
  );
}

export default function Sales() {
  const { t } = useT();
  const today = new Date().toISOString().slice(0, 10);
  const [from, setFrom] = useState(today);
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const { data, reload } = useLoad(() => api.get(`/api/sales?from=${from}T00:00:00&status=${status}`), [from, status]);
  const [sel, setSel] = useState(null);
  const rows = (data || []).filter((s) => !q || s.receipt_no.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="stack">
      <div className="row gap wrap">
        <Field label="Depuis le"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="Statut"><select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Tous</option><option value="completed">Finalisées</option><option value="pending">En attente</option><option value="cancelled">Annulées</option></select></Field>
        <Field label="N° de reçu"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="V-C1-…" /></Field>
      </div>
      <Table rows={rows} onRow={(r) => setSel(r.id)} cols={[
        { k: 'receipt_no', label: t('receipt') }, { k: 'created_at', label: 'Date', render: (r) => fmtDate(r.created_at) }, { k: 'cashier', label: 'Caissier' },
        { k: 'status', label: 'Statut', render: (r) => <span className={`badge ${r.status}`}>{STATUS[r.status]}</span> }, { k: 'total', label: t('total'), num: true, render: (r) => money(r.total_minor) },
      ]} />
      {sel && <SaleDetail id={sel} onClose={() => setSel(null)} onChanged={reload} />}
    </div>
  );
}
