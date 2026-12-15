import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, uuid, money, toMinorInput, fmtRate } from '../api.js';
import { useT, METHOD_LABEL } from '../i18n.js';
import { useApp, Modal, Field, ErrorBox, useLoad, CameraScan } from '../ui.jsx';
import Receipt from './Receipt.jsx';

export function OpenCash({ onOpened }) {
  const { t } = useT();
  const [htg, setHtg] = useState('');
  const [usd, setUsd] = useState('');
  const [err, setErr] = useState(null);
  const submit = async (e) => {
    e.preventDefault();
    try { await api.op('cash.open', { opening: { HTG: htg || '0', USD: usd || '0' } }); onOpened(); } catch (x) { setErr(x); }
  };
  return (
    <form className="card narrow" onSubmit={submit}>
      <h2>{t('openCash')}</h2>
      <p className="muted">{t('noSession')}</p>
      <Field label={`${t('openingFloat')} (HTG)`}><input inputMode="decimal" value={htg} onChange={(e) => setHtg(e.target.value)} placeholder="0,00" autoFocus /></Field>
      <Field label={`${t('openingFloat')} (USD)`}><input inputMode="decimal" value={usd} onChange={(e) => setUsd(e.target.value)} placeholder="0,00" /></Field>
      <ErrorBox error={err} />
      <button className="btn primary big">{t('openCash')}</button>
    </form>
  );
}

function estimate(cart, cartDiscount, tax) {
  const subtotal = cart.reduce((a, l) => a + l.product.price_minor * l.qty, 0);
  const lineDisc = cart.reduce((a, l) => a + (toMinorInput(l.discount) || 0), 0);
  const disc = lineDisc + (toMinorInput(cartDiscount) || 0);
  const net = Math.max(0, subtotal - disc);
  let taxAmt = 0, total = net;
  if (tax?.enabled) {
    const r = Number(tax.ratePct) / 100;
    if (tax.inclusive) taxAmt = net - Math.round(net / (1 + r)); else { taxAmt = Math.round(net * r); total = net + taxAmt; }
  }
  return { subtotal, disc, taxAmt, total };
}

function ImeiPicker({ line, onSave, onClose }) {
  const { t } = useT();
  const { data } = useLoad(() => api.get(`/api/products/${line.product.id}`), [line.product.id]);
  const [sel, setSel] = useState(line.serials);
  const [scan, setScan] = useState('');
  const avail = data?.serialsInStock || [];
  const toggle = (s) => setSel((x) => (x.includes(s) ? x.filter((y) => y !== s) : [...x, s]));
  return (
    <Modal title={`${t('chooseImei')} · ${line.product.name}`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (scan.trim()) { if (!sel.includes(scan.trim())) toggle(scan.trim()); setScan(''); } }}>
        <input autoFocus placeholder="Scanner un IMEI" value={scan} onChange={(e) => setScan(e.target.value)} />
      </form>
      <div className="chips">
        {avail.map((s) => <button key={s} className={`chip ${sel.includes(s) ? 'on' : ''}`} onClick={() => toggle(s)}>{s}</button>)}
        {sel.filter((s) => !avail.includes(s)).map((s) => <button key={s} className="chip warn on" onClick={() => toggle(s)}>{s} (non disponible ?)</button>)}
      </div>
      {!avail.length && <p className="muted">Aucun IMEI en stock pour ce produit.</p>}
      <button className="btn primary big" disabled={!sel.length} onClick={() => onSave(sel)}>{t('save')} ({sel.length})</button>
    </Modal>
  );
}

function PayModal({ total, rate, onClose, onPay, busy, error }) {
  const { t } = useT();
  const [pays, setPays] = useState([{ method: 'cash', currency: 'HTG', amount: (total / 100).toFixed(2), confirmed: false, reference: '' }]);
  const [changeCurrency, setChangeCurrency] = useState('HTG');
  const htg = (p) => { const m = toMinorInput(p.amount) || 0; return p.currency === 'USD' ? (rate ? Math.round(m * Number(rate)) : 0) : m; };
  const paid = pays.reduce((a, p) => a + htg(p), 0);
  const remaining = total - paid;
  const upd = (i, k, v) => setPays((x) => x.map((p, j) => (j === i ? { ...p, [k]: v } : p)));
  const changeHtg = Math.max(0, -remaining);
  const changeShown = changeCurrency === 'USD' && rate ? `${money(Math.floor(changeHtg / Number(rate)), 'USD')}` : money(changeHtg, 'HTG');
  const pendingElectronic = pays.some((p) => p.method !== 'cash' && !p.confirmed);
  return (
    <Modal title={t('pay')} onClose={onClose} wide>
      <div className="pay-total"><span>{t('total')}</span><strong>{money(total)}</strong>{rate && <small>≈ {money(Math.round(total / Number(rate)), 'USD')} · 1 USD = {fmtRate(rate)} HTG</small>}</div>
      {pays.map((p, i) => (
        <div key={i} className="pay-row">
          <select value={p.method} onChange={(e) => upd(i, 'method', e.target.value)}>{Object.entries(METHOD_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <select value={p.currency} onChange={(e) => upd(i, 'currency', e.target.value)}><option>HTG</option><option disabled={!rate}>USD</option></select>
          <input inputMode="decimal" value={p.amount} onChange={(e) => upd(i, 'amount', e.target.value)} aria-label={t('amount')} />
          {p.method !== 'cash' && (
            <>
              <input placeholder="Réf. transaction" value={p.reference} onChange={(e) => upd(i, 'reference', e.target.value)} />
              <label className="check"><input type="checkbox" checked={p.confirmed} onChange={(e) => upd(i, 'confirmed', e.target.checked)} />{t('confirmed')}</label>
            </>
          )}
          {pays.length > 1 && <button className="btn ghost" onClick={() => setPays((x) => x.filter((_, j) => j !== i))}>✕</button>}
        </div>
      ))}
      <div className="row gap wrap">
        <button className="btn" onClick={() => setPays((x) => [...x, { method: 'cash', currency: 'USD', amount: '', confirmed: false, reference: '' }])} disabled={!rate}>+ USD</button>
        <button className="btn" onClick={() => setPays((x) => [...x, { method: 'moncash', currency: 'HTG', amount: remaining > 0 ? (remaining / 100).toFixed(2) : '', confirmed: false, reference: '' }])}>+ MonCash</button>
        <button className="btn" onClick={() => setPays((x) => [...x, { method: 'card', currency: 'HTG', amount: remaining > 0 ? (remaining / 100).toFixed(2) : '', confirmed: false, reference: '' }])}>+ Carte</button>
        <button className="btn" onClick={() => setPays((x) => [...x, { method: 'cash', currency: 'HTG', amount: remaining > 0 ? (remaining / 100).toFixed(2) : '', confirmed: false, reference: '' }])}>+ {t('addPayment')}</button>
      </div>
      {!rate && <div className="alert warn">Aucun taux de change saisi : paiements en USD indisponibles (le responsable saisit le taux dans Paramètres).</div>}
      <div className="pay-sum">
        <div>{t('remaining')} : <strong className={remaining > 0 ? 'neg' : ''}>{money(Math.max(0, remaining))}</strong></div>
        <div>{t('change')} : <strong className="change">{changeShown}</strong>
          <select value={changeCurrency} onChange={(e) => setChangeCurrency(e.target.value)} aria-label={t('changeIn')}><option value="HTG">{t('changeIn')} HTG</option><option value="USD" disabled={!rate}>{t('changeIn')} USD</option></select>
        </div>
      </div>
      {pendingElectronic && <div className="alert warn">Paiement électronique non confirmé : la vente restera « en attente » sans sortie de stock jusqu'à confirmation.</div>}
      <ErrorBox error={error} />
      <button className="btn primary huge" disabled={busy || remaining > 0} onClick={() => onPay(pays.map((p) => ({ method: p.method, currency: p.currency, amount: p.amount, confirmed: p.confirmed, reference: p.reference || undefined })), changeCurrency)}>
        {busy ? '…' : t('validate')}
      </button>
    </Modal>
  );
}

export default function Pos() {
  const { t } = useT();
  const app = useApp();
  const session = useLoad(() => api.get('/api/cash/current'), []);
  const [q, setQ] = useState('');
  const [results, setResults] = useState([]);
  const [cart, setCart] = useState([]);
  const [cartDiscount, setCartDiscount] = useState('');
  const [imeiLine, setImeiLine] = useState(null);
  const [paying, setPaying] = useState(false);
  const [approver, setApprover] = useState(null);
  const [askApproval, setAskApproval] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState(null);
  const opIdRef = useRef(null);
  const searchRef = useRef();
  const est = useMemo(() => estimate(cart, cartDiscount, app.status?.tax), [cart, cartDiscount, app.status]);

  useEffect(() => {
    if (!q.trim()) { setResults([]); return; }
    const h = setTimeout(() => api.get(`/api/products?q=${encodeURIComponent(q)}`).then(setResults).catch(() => {}), 200);
    return () => clearTimeout(h);
  }, [q]);

  const addProduct = (p, serial) => {
    opIdRef.current = null;
    setCart((c) => {
      const i = c.findIndex((l) => l.product.id === p.id);
      if (i >= 0) {
        const l = c[i];
        if (p.serialized) return serial && !l.serials.includes(serial) ? c.map((x, j) => (j === i ? { ...x, serials: [...x.serials, serial], qty: x.serials.length + 1 } : x)) : c;
        return c.map((x, j) => (j === i ? { ...x, qty: x.qty + 1 } : x));
      }
      return [...c, { product: p, qty: p.serialized ? (serial ? 1 : 0) : 1, serials: serial ? [serial] : [], discount: '' }];
    });
    if (p.serialized && !serial) setImeiLine(p.id);
    setQ(''); setResults([]); searchRef.current?.focus();
  };

  const onScan = async (e) => {
    e.preventDefault();
    if (!q.trim()) return;
    try {
      const r = await api.get(`/api/lookup?code=${encodeURIComponent(q.trim())}`);
      if (r) {
        if (r.serial && r.serial.status !== 'in_stock') { setErr(new Error(`IMEI ${r.serial.serial} non disponible (${r.serial.status === 'sold' ? 'déjà vendu' : r.serial.status})`)); setQ(''); return; }
        addProduct(r.product, r.serial?.serial);
      } else if (results.length === 1) addProduct(results[0]);
    } catch (x) { setErr(x); }
  };

  const setQty = (id, d) => { opIdRef.current = null; setCart((c) => c.map((l) => (l.product.id === id && !l.product.serialized ? { ...l, qty: Math.max(1, l.qty + d) } : l))); };
  const remove = (id) => { opIdRef.current = null; setCart((c) => c.filter((l) => l.product.id !== id)); };
  const reset = () => { setCart([]); setCartDiscount(''); setApprover(null); opIdRef.current = null; setErr(null); };

  const pay = async (payments, changeCurrency) => {
    setBusy(true); setErr(null);
    // même identifiant tant que le panier ne change pas : une nouvelle tentative après coupure ne double pas la vente
    if (!opIdRef.current) opIdRef.current = uuid();
    try {
      const r = await api.op('sale.create', {
        lines: cart.map((l) => ({ productId: l.product.id, qty: l.product.serialized ? l.serials.length : l.qty, serials: l.serials, discount: l.discount || undefined })),
        cartDiscount: cartDiscount || undefined, payments, changeCurrency, approver: approver || undefined,
      }, opIdRef.current);
      setPaying(false); reset(); session.reload(); app.refreshStatus();
      setReceipt(r);
      app.notify(r.status === 'pending' ? 'Vente en attente de confirmation du paiement' : `Vente ${r.receiptNo} enregistrée`);
    } catch (x) {
      if (x.code === 'DISCOUNT_APPROVAL') { setPaying(false); setAskApproval({ payments, changeCurrency, message: x.message }); opIdRef.current = null; }
      else { setErr(x); if (x.code !== 'NETWORK') opIdRef.current = null; }
    } finally { setBusy(false); }
  };

  if (!app.canSell) return <div className="card narrow"><h2>{t('pos')}</h2><div className="alert warn">{t('offlineSalesBlocked')}</div></div>;
  if (session.loading && !session.data) return <div className="muted">…</div>;
  if (!session.data) return <OpenCash onOpened={() => session.reload()} />;

  const cartOk = cart.length && cart.every((l) => (l.product.serialized ? l.serials.length > 0 : l.qty > 0));
  return (
    <div className="pos">
      <section className="pos-left">
        <form onSubmit={onScan} className="row gap">
          <CameraScan onCode={(c) => { setQ(c); setTimeout(() => searchRef.current?.form?.requestSubmit(), 50); }} />
          <input ref={searchRef} className="search" autoFocus placeholder={t('search')} value={q} onChange={(e) => setQ(e.target.value)} />
        </form>
        <div className="grid">
          {results.map((p) => (
            <button key={p.id} className="tile" onClick={() => addProduct(p)} disabled={p.qty <= 0}>
              <strong>{p.name}</strong>
              <span>{money(p.price_minor)}</span>
              <small className={p.qty <= p.min_stock ? 'neg' : ''}>{p.qty > 0 ? `${p.qty} ${t('inStock')}` : t('outOfStock')}{p.serialized ? ' · IMEI' : ''}</small>
            </button>
          ))}
        </div>
        {!q && <p className="muted">Scannez un code-barres ou un IMEI, ou tapez un nom. Entrée pour ajouter.</p>}
      </section>
      <section className="pos-right card">
        <h2>{t('cart')}</h2>
        {!cart.length && <p className="muted">{t('emptyCart')}</p>}
        {cart.map((l) => (
          <div key={l.product.id} className="cart-line">
            <div className="cl-name"><strong>{l.product.name}</strong><small>{money(l.product.price_minor)}</small>
              {!!l.product.serialized && <button className="link" onClick={() => setImeiLine(l.product.id)}>{l.serials.length ? l.serials.join(', ') : `⚠ ${t('chooseImei')}`}</button>}
            </div>
            <div className="qty">
              <button className="btn" onClick={() => setQty(l.product.id, -1)} disabled={l.product.serialized}>−</button>
              <span>{l.product.serialized ? l.serials.length : l.qty}</span>
              <button className="btn" onClick={() => setQty(l.product.id, 1)} disabled={l.product.serialized}>+</button>
            </div>
            <input className="disc" placeholder={t('discount')} inputMode="decimal" value={l.discount} onChange={(e) => { opIdRef.current = null; setCart((c) => c.map((x) => (x.product.id === l.product.id ? { ...x, discount: e.target.value } : x))); }} />
            <button className="btn ghost" onClick={() => remove(l.product.id)} aria-label="Retirer">✕</button>
          </div>
        ))}
        <Field label={t('cartDiscount')}><input inputMode="decimal" value={cartDiscount} onChange={(e) => { opIdRef.current = null; setCartDiscount(e.target.value); }} placeholder="0,00" /></Field>
        {approver && <div className="alert ok">Remise autorisée par {approver.username}</div>}
        <div className="totals">
          <div><span>{t('subtotal')}</span><span>{money(est.subtotal)}</span></div>
          {est.disc > 0 && <div><span>{t('discount')}</span><span>-{money(est.disc)}</span></div>}
          {app.status?.tax?.enabled && <div><span>{app.status.tax.name} {app.status.tax.ratePct} % {app.status.tax.inclusive ? '(incl.)' : ''}</span><span>{money(est.taxAmt)}</span></div>}
          <div className="grand"><span>{t('total')}</span><span>{money(est.total)}</span></div>
          {app.status?.rate && <small className="muted">≈ {money(Math.round(est.total / Number(app.status.rate.rate)), 'USD')}</small>}
        </div>
        <ErrorBox error={err} />
        <button className="btn primary huge" disabled={!cartOk} onClick={() => { setErr(null); setPaying(true); }}>{t('pay')} {money(est.total)}</button>
        {cart.length > 0 && <button className="btn ghost" onClick={reset}>{t('cancel')}</button>}
      </section>
      {imeiLine && <ImeiPicker line={cart.find((l) => l.product.id === imeiLine)} onClose={() => { setImeiLine(null); setCart((c) => c.filter((l) => !l.product.serialized || l.serials.length)); }}
        onSave={(serials) => { opIdRef.current = null; setCart((c) => c.map((l) => (l.product.id === imeiLine ? { ...l, serials, qty: serials.length } : l))); setImeiLine(null); }} />}
      {paying && <PayModal total={est.total} rate={app.status?.rate?.rate} onClose={() => setPaying(false)} onPay={pay} busy={busy} error={err} />}
      {askApproval && <Approval message={askApproval.message} onClose={() => setAskApproval(null)} onOk={(a) => { setApprover(a); const p = askApproval; setAskApproval(null); setTimeout(() => { setPaying(true); }, 0); void p; }} />}
      {receipt && <Receipt id={receipt.id} onClose={() => setReceipt(null)} onNew={() => setReceipt(null)} />}
    </div>
  );
}

export function Approval({ message, onOk, onClose }) {
  const { t } = useT();
  const [u, setU] = useState('');
  const [p, setP] = useState('');
  return (
    <Modal title={t('approval')} onClose={onClose}>
      <div className="alert warn">{message}</div>
      <Field label={t('approverUser')}><input autoFocus value={u} onChange={(e) => setU(e.target.value)} autoCapitalize="none" /></Field>
      <Field label={t('pin')}><input type="password" inputMode="numeric" value={p} onChange={(e) => setP(e.target.value)} /></Field>
      <button className="btn primary big" disabled={!u || p.length < 4} onClick={() => onOk({ username: u, pin: p })}>OK</button>
    </Modal>
  );
}
