import React, { useEffect, useState } from 'react';
import { api, money, fmtDate, snapshot, uuid } from '../api.js';
import { useT, MOVE_LABEL } from '../i18n.js';
import { useApp, Modal, Field, ErrorBox, useLoad, Table } from '../ui.jsx';

const isMgr = (u) => u && (u.role === 'owner' || u.role === 'manager');

function ProductForm({ product, onClose, onSaved }) {
  const app = useApp();
  const cats = useLoad(() => api.get('/api/categories'), []);
  const sups = useLoad(() => api.get('/api/suppliers'), []);
  const p = product || {};
  const [f, setF] = useState({
    name: p.name || '', sku: p.sku || '', barcode: p.barcode || '', groupName: p.group_name || '', categoryId: p.category_id || '', supplierId: p.supplier_id || '',
    price: p.price_minor !== undefined ? (p.price_minor / 100).toFixed(2) : '', cost: p.cost_minor !== undefined ? (p.cost_minor / 100).toFixed(2) : '',
    unit: p.unit || 'unité', minStock: p.min_stock ?? 0, location: p.location || '', serialized: !!p.serialized,
    modele: p.attributes?.modele || '', couleur: p.attributes?.couleur || '', capacite: p.attributes?.capacite || '',
  });
  const [err, setErr] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const owner = app.user.role === 'owner';
  const save = async () => {
    setErr(null);
    try {
      const attributes = Object.fromEntries(['modele', 'couleur', 'capacite'].filter((k) => f[k]).map((k) => [k, f[k]]));
      const input = { id: p.id, name: f.name, sku: f.sku, barcode: f.barcode || null, groupName: f.groupName || null, categoryId: f.categoryId || null, supplierId: f.supplierId || null,
        price: f.price, unit: f.unit, minStock: Number(f.minStock), location: f.location || null, serialized: f.serialized, attributes };
      if (owner && f.cost !== '') input.cost = f.cost;
      await api.op('product.upsert', input);
      onSaved();
    } catch (x) { setErr(x); }
  };
  return (
    <Modal title={p.id ? `Modifier · ${p.name}` : 'Nouvel article'} onClose={onClose} wide>
      <div className="form-grid">
        <Field label="Nom"><input value={f.name} onChange={set('name')} /></Field>
        <Field label="SKU"><input value={f.sku} onChange={set('sku')} /></Field>
        <Field label="Code-barres"><input value={f.barcode} onChange={set('barcode')} /></Field>
        <Field label="Groupe de variantes" hint="Ex. « Lakay A5 » regroupe les couleurs et capacités"><input value={f.groupName} onChange={set('groupName')} /></Field>
        <Field label="Catégorie"><select value={f.categoryId} onChange={set('categoryId')}><option value="">—</option>{(cats.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label="Fournisseur"><select value={f.supplierId} onChange={set('supplierId')}><option value="">—</option>{(sups.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label="Prix de vente (HTG)"><input inputMode="decimal" value={f.price} onChange={set('price')} /></Field>
        {owner && <Field label="Coût d'achat (HTG)"><input inputMode="decimal" value={f.cost} onChange={set('cost')} /></Field>}
        <Field label="Unité"><input value={f.unit} onChange={set('unit')} /></Field>
        <Field label="Stock minimum"><input type="number" min="0" value={f.minStock} onChange={set('minStock')} /></Field>
        <Field label="Emplacement"><input value={f.location} onChange={set('location')} /></Field>
        <Field label="Modèle"><input value={f.modele} onChange={set('modele')} /></Field>
        <Field label="Couleur"><input value={f.couleur} onChange={set('couleur')} /></Field>
        <Field label="Capacité"><input value={f.capacite} onChange={set('capacite')} /></Field>
        <label className="check"><input type="checkbox" checked={f.serialized} onChange={set('serialized')} />Suivi par IMEI / numéro de série</label>
      </div>
      <ErrorBox error={err} />
      <button className="btn primary big" onClick={save}>Enregistrer</button>
    </Modal>
  );
}

function ProductDetail({ id, onClose, onChanged }) {
  const { t } = useT();
  const app = useApp();
  const { data: p, reload } = useLoad(() => api.get(`/api/products/${id}`), [id]);
  const [edit, setEdit] = useState(false);
  if (!p) return null;
  return (
    <Modal title={p.name} onClose={onClose} wide>
      <div className="kv">
        <div><span>SKU</span><b>{p.sku}</b></div><div><span>Code-barres</span><b>{p.barcode || '—'}</b></div>
        <div><span>Stock</span><b className={p.qty <= p.min_stock ? 'neg' : ''}>{p.qty} {p.unit}</b></div><div><span>Minimum</span><b>{p.min_stock}</b></div>
        <div><span>Prix</span><b>{money(p.price_minor)}</b></div>{p.cost_minor !== undefined && <div><span>Coût</span><b>{money(p.cost_minor)}</b></div>}
        <div><span>Catégorie</span><b>{p.category || '—'}</b></div><div><span>Fournisseur</span><b>{p.supplier || '—'}</b></div>
        <div><span>Emplacement</span><b>{p.location || '—'}</b></div><div><span>Variante</span><b>{Object.values(p.attributes || {}).join(' · ') || '—'}</b></div>
      </div>
      {p.serialized ? <><h3>IMEI en stock ({p.serialsInStock.length})</h3><div className="chips">{p.serialsInStock.map((s) => <span key={s} className="chip">{s}</span>)}</div></> : null}
      <h3>{t('movements')}</h3>
      <Table rows={p.movements} cols={[
        { k: 'created_at', label: 'Date', render: (m) => fmtDate(m.created_at) }, { k: 'type', label: 'Type', render: (m) => MOVE_LABEL[m.type] || m.type },
        { k: 'qty', label: t('qty'), num: true, render: (m) => (m.qty > 0 ? `+${m.qty}` : m.qty) }, { k: 'reason', label: t('reason') }, { k: 'user', label: 'Par' }, { k: 'device_id', label: 'Appareil' },
      ]} />
      {isMgr(app.user) && <button className="btn big" onClick={() => setEdit(true)}>Modifier la fiche</button>}
      {edit && <ProductForm product={p} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); reload(); onChanged(); }} />}
    </Modal>
  );
}

function ProductPicker({ value, onChange }) {
  const [q, setQ] = useState('');
  const { data } = useLoad(() => api.get(`/api/products?q=${encodeURIComponent(q)}`), [q]);
  return (
    <div className="picker">
      <input placeholder="Rechercher / scanner" value={q} onChange={(e) => setQ(e.target.value)} />
      <select value={value?.id || ''} onChange={(e) => onChange((data || []).find((p) => p.id === e.target.value))} size={4}>
        {(data || []).map((p) => <option key={p.id} value={p.id}>{p.name} · {p.sku} · stock {p.qty}</option>)}
      </select>
    </div>
  );
}

function Receive({ onDone }) {
  const [lines, setLines] = useState([]);
  const [prod, setProd] = useState(null);
  const [qty, setQty] = useState(1);
  const [cost, setCost] = useState('');
  const [serials, setSerials] = useState('');
  const [ref, setRef] = useState('');
  const [err, setErr] = useState(null);
  const [opId, setOpId] = useState(uuid());
  const add = () => {
    if (!prod) return;
    const list = serials.split(/[\s,;]+/).filter(Boolean);
    setLines([...lines, { product: prod, qty: prod.serialized ? list.length : Number(qty), unitCost: cost || undefined, serials: list }]);
    setProd(null); setQty(1); setCost(''); setSerials('');
  };
  const submit = async () => {
    setErr(null);
    try {
      await api.op('stock.receive', { reference: ref, lines: lines.map((l) => ({ productId: l.product.id, qty: l.qty, unitCost: l.unitCost, serials: l.serials })) }, opId);
      setLines([]); setRef(''); setOpId(uuid()); onDone('Réception enregistrée');
    } catch (x) { setErr(x); }
  };
  return (
    <div className="card stack">
      <h3>Entrée de marchandises</h3>
      <Field label="Référence (bon de livraison)"><input value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
      <ProductPicker value={prod} onChange={setProd} />
      {prod && (
        <div className="row gap wrap">
          {!prod.serialized && <Field label="Quantité"><input type="number" min="1" value={qty} onChange={(e) => setQty(e.target.value)} /></Field>}
          <Field label="Coût unitaire (HTG, facultatif)"><input inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} /></Field>
          {!!prod.serialized && <Field label="IMEI (un par ligne ou scannés)"><textarea rows={4} value={serials} onChange={(e) => setSerials(e.target.value)} /></Field>}
          <button className="btn" onClick={add}>Ajouter la ligne</button>
        </div>
      )}
      <Table rows={lines} cols={[{ k: 'n', label: 'Produit', render: (l) => l.product.name }, { k: 'qty', label: 'Qté', num: true }, { k: 's', label: 'IMEI', render: (l) => l.serials.length }]} empty="Aucune ligne" />
      <ErrorBox error={err} />
      <button className="btn primary big" disabled={!lines.length} onClick={submit}>Valider la réception</button>
    </div>
  );
}

function Adjust({ onDone }) {
  const [prod, setProd] = useState(null);
  const [type, setType] = useState('damaged');
  const [qty, setQty] = useState(1);
  const [reason, setReason] = useState('');
  const [serials, setSerials] = useState('');
  const [err, setErr] = useState(null);
  const submit = async () => {
    setErr(null);
    try {
      await api.op('stock.adjust', { productId: prod.id, type, qty: Number(qty), reason, serials: serials.split(/[\s,;]+/).filter(Boolean) });
      setProd(null); setReason(''); setSerials(''); onDone('Mouvement enregistré');
    } catch (x) { setErr(x); }
  };
  return (
    <div className="card stack">
      <h3>Sorties, pertes, articles endommagés, corrections</h3>
      <ProductPicker value={prod} onChange={setProd} />
      <div className="row gap wrap">
        <Field label="Type"><select value={type} onChange={(e) => setType(e.target.value)}>
          <option value="damaged">Article endommagé</option><option value="loss">Perte / vol</option><option value="exit">Sortie (usage interne)</option>
          <option value="supplier_return">Retour fournisseur</option><option value="correction">Correction (+/-)</option></select></Field>
        <Field label="Quantité" hint={type === 'correction' ? 'Négatif pour retirer' : ''}><input type="number" value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
        <Field label="Motif (obligatoire)"><input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        {!!prod?.serialized && <Field label="IMEI concernés"><textarea rows={3} value={serials} onChange={(e) => setSerials(e.target.value)} /></Field>}
      </div>
      <ErrorBox error={err} />
      <button className="btn primary big" disabled={!prod || !reason} onClick={submit}>Enregistrer</button>
    </div>
  );
}

function Import({ onDone }) {
  const [preview, setPreview] = useState(null);
  const [name, setName] = useState('');
  const [err, setErr] = useState(null);
  const load = async (file) => {
    setErr(null); setName(file.name);
    try { setPreview(await api.post('/api/import/preview', { csv: await file.text() })); } catch (x) { setErr(x); }
  };
  const commit = async () => {
    try { const r = await api.op('stock.import', { rows: preview.valid, fileName: name }); setPreview(null); onDone(`${r.imported} ligne(s) importée(s), ${r.initialUnits} unité(s) de stock initial`); } catch (x) { setErr(x); }
  };
  const report = async () => {
    const r = await fetch(api.url('/api/import/rejected-report'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rejected: preview.rejected }) });
    const url = URL.createObjectURL(await r.blob());
    Object.assign(document.createElement('a'), { href: url, download: 'lignes-rejetees.csv' }).click();
  };
  return (
    <div className="card stack">
      <h3>Import CSV des articles et du stock initial</h3>
      <p className="muted">Séparateur « ; » ou « , ». <a href={api.url('/api/import/template')} target="_blank" rel="noreferrer">Télécharger le modèle</a>. Le stock initial est enregistré comme un mouvement.</p>
      <input type="file" accept=".csv,text/csv" onChange={(e) => e.target.files[0] && load(e.target.files[0])} />
      <ErrorBox error={err} />
      {preview && (
        <>
          <div className="row gap"><span className="badge completed">{preview.valid.length} valide(s)</span><span className="badge cancelled">{preview.rejected.length} rejetée(s)</span></div>
          <Table rows={preview.valid} cols={[{ k: 'line', label: 'Ligne' }, { k: 'name', label: 'Nom' }, { k: 'sku', label: 'SKU' }, { k: 'p', label: 'Prix', render: (r) => money(r.priceMinor) }, { k: 'initialQty', label: 'Stock initial', num: true }, { k: 's', label: 'IMEI', render: (r) => r.serials.length }]} />
          {preview.rejected.length > 0 && <>
            <h4>Lignes rejetées</h4>
            <Table rows={preview.rejected} cols={[{ k: 'line', label: 'Ligne' }, { k: 'e', label: 'Motifs', render: (r) => r.errors.join(' · ') }]} />
            <button className="btn" onClick={report}>Télécharger le rapport des rejets</button>
          </>}
          <button className="btn primary big" disabled={!preview.valid.length} onClick={commit}>Importer les {preview.valid.length} ligne(s) valide(s)</button>
        </>
      )}
    </div>
  );
}

export default function Stock() {
  const { t } = useT();
  const app = useApp();
  const [tab, setTab] = useState('list');
  const [q, setQ] = useState('');
  const [low, setLow] = useState(false);
  const [sel, setSel] = useState(null);
  const [creating, setCreating] = useState(false);
  const [snap, setSnap] = useState(snapshot.get());
  const list = useLoad(() => api.get(`/api/products?q=${encodeURIComponent(q)}${low ? '&low=1' : ''}`), [q, low]);
  const reorder = useLoad(() => (tab === 'reorder' ? api.get('/api/reorder') : Promise.resolve(null)), [tab]);
  useEffect(() => { if (app.reachable) snapshot.refresh().then(setSnap).catch(() => {}); }, [app.reachable]);
  const offline = !!list.error && list.error.code === 'NETWORK';
  const rows = offline && snap ? snap.products.filter((p) => !q || `${p.name} ${p.sku} ${p.barcode}`.toLowerCase().includes(q.toLowerCase())).map((p) => ({ ...p, price_minor: p.priceMinor, min_stock: p.minStock })) : list.data || [];
  const tabs = [['list', t('products')], ['reorder', t('reorder')], ...(isMgr(app.user) ? [['receive', t('receive')], ['adjust', t('adjust')], ['import', t('import')]] : [])];
  const done = (m) => { app.notify(m); list.reload(); app.refreshStatus(); };
  return (
    <div className="stack">
      <div className="tabs">{tabs.map(([k, l]) => <button key={k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
      {tab === 'list' && (
        <>
          <div className="row gap wrap">
            <input className="search" placeholder={t('search')} value={q} onChange={(e) => setQ(e.target.value)} />
            <label className="check"><input type="checkbox" checked={low} onChange={(e) => setLow(e.target.checked)} />{t('lowStock')}</label>
            {isMgr(app.user) && <button className="btn" onClick={() => setCreating(true)}>+ Article</button>}
            {isMgr(app.user) && <a className="btn" href={api.url('/api/export/products.csv')}>{t('export')} articles</a>}
            {isMgr(app.user) && <a className="btn" href={api.url('/api/export/movements.csv')}>{t('export')} mouvements</a>}
          </div>
          {offline && <div className="alert warn">{t('offline')} · {t('stockAsOf')} {snap ? fmtDate(snap.generatedAt) : '—'}</div>}
          {!offline && snap && <div className="muted">{t('stockAsOf')} {fmtDate(snap.generatedAt)}</div>}
          <Table rows={rows} onRow={offline ? undefined : (r) => setSel(r.id)} cols={[
            { k: 'name', label: t('product'), render: (p) => <>{p.name}{p.serialized ? ' 📱' : ''}</> }, { k: 'sku', label: 'SKU' },
            { k: 'qty', label: t('stock'), num: true, render: (p) => <b className={p.qty <= p.min_stock ? 'neg' : ''}>{p.qty}</b> },
            { k: 'min_stock', label: 'Min', num: true }, { k: 'price', label: t('price'), num: true, render: (p) => money(p.price_minor) }, { k: 'location', label: 'Empl.' },
          ]} />
        </>
      )}
      {tab === 'reorder' && <Table rows={reorder.data || []} empty="Aucun article sous le minimum" cols={[
        { k: 'name', label: t('product') }, { k: 'supplier', label: 'Fournisseur' }, { k: 'qty', label: t('stock'), num: true }, { k: 'min_stock', label: 'Min', num: true }, { k: 'suggested', label: 'Qté suggérée', num: true },
      ]} />}
      {tab === 'receive' && <Receive onDone={done} />}
      {tab === 'adjust' && <Adjust onDone={done} />}
      {tab === 'import' && <Import onDone={done} />}
      {sel && <ProductDetail id={sel} onClose={() => setSel(null)} onChanged={list.reload} />}
      {creating && <ProductForm onClose={() => setCreating(false)} onSaved={() => { setCreating(false); list.reload(); }} />}
    </div>
  );
}
