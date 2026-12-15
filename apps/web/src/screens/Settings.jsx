import React, { useState } from 'react';
import { api, fmtDate, fmtRate } from '../api.js';
import { ROLE_LABEL } from '../i18n.js';
import { useApp, Field, ErrorBox, useLoad, Table } from '../ui.jsx';

function Rate() {
  const app = useApp();
  const [rate, setRate] = useState('');
  const [err, setErr] = useState(null);
  const save = async () => { setErr(null); try { await api.op('rate.set', { rate }); setRate(''); app.notify('Taux enregistré'); app.refreshStatus(); } catch (x) { setErr(x); } };
  return (
    <div className="card stack">
      <h3>Taux de change du jour</h3>
      <p>Actuel : <b>1 USD = {fmtRate(app.status?.rate?.rate)} HTG</b> {app.status?.rate && `(saisi le ${fmtDate(app.status.rate.created_at)})`}</p>
      <div className="row gap"><input inputMode="decimal" placeholder="132,50" value={rate} onChange={(e) => setRate(e.target.value)} /><button className="btn primary" onClick={save} disabled={!rate}>Enregistrer</button></div>
      <ErrorBox error={err} />
    </div>
  );
}

function StoreSettings() {
  const app = useApp();
  const { data, reload } = useLoad(() => api.get('/api/settings'), []);
  const [f, setF] = useState(null);
  const [err, setErr] = useState(null);
  if (!data) return null;
  const v = f || data;
  const set = (k, val) => setF({ ...v, [k]: val });
  const save = async () => {
    setErr(null);
    try {
      const { rate, ...values } = v;
      await api.op('settings.update', { values });
      setF(null); reload(); app.notify('Paramètres enregistrés'); app.refreshStatus();
    } catch (x) { setErr(x); }
  };
  return (
    <div className="card stack">
      <h3>Magasin, taxes et règles</h3>
      <div className="form-grid">
        <Field label="Nom du magasin"><input value={v.storeName} onChange={(e) => set('storeName', e.target.value)} /></Field>
        <Field label="Adresse"><input value={v.storeAddress} onChange={(e) => set('storeAddress', e.target.value)} /></Field>
        <Field label="Téléphone"><input value={v.storePhone} onChange={(e) => set('storePhone', e.target.value)} /></Field>
        <Field label="Type de commerce" hint="Les catégories et le suivi IMEI s'adaptent à tout commerce"><input value={v.businessType} onChange={(e) => set('businessType', e.target.value)} /></Field>
        <label className="check"><input type="checkbox" checked={v.tax.enabled} onChange={(e) => set('tax', { ...v.tax, enabled: e.target.checked })} />Appliquer une taxe</label>
        <Field label="Nom de la taxe"><input value={v.tax.name} onChange={(e) => set('tax', { ...v.tax, name: e.target.value })} /></Field>
        <Field label="Taux (%)"><input inputMode="decimal" value={v.tax.ratePct} onChange={(e) => set('tax', { ...v.tax, ratePct: e.target.value })} /></Field>
        <label className="check"><input type="checkbox" checked={v.tax.inclusive} onChange={(e) => set('tax', { ...v.tax, inclusive: e.target.checked })} />Prix affichés taxe incluse</label>
        <Field label="Remise max. caissier (%)"><input value={v.cashierMaxDiscountPct} onChange={(e) => set('cashierMaxDiscountPct', e.target.value)} /></Field>
        <Field label="Remise max. responsable (%)"><input value={v.managerMaxDiscountPct} onChange={(e) => set('managerMaxDiscountPct', e.target.value)} /></Field>
        <Field label="Caisse autorisée à vendre hors ligne" hint="Une seule par magasin (identifiant d'appareil)"><input value={v.offlineSaleDeviceId} onChange={(e) => set('offlineSaleDeviceId', e.target.value)} /></Field>
        <Field label="Langue par défaut"><select value={v.defaultLanguage} onChange={(e) => set('defaultLanguage', e.target.value)}><option value="fr">Français</option><option value="ht">Kreyòl</option></select></Field>
        <Field label="Pied de reçu"><input value={v.receiptFooter} onChange={(e) => set('receiptFooter', e.target.value)} /></Field>
      </div>
      <ErrorBox error={err} />
      <button className="btn primary big" onClick={save} disabled={!f}>Enregistrer</button>
    </div>
  );
}

function Users() {
  const app = useApp();
  const { data, reload } = useLoad(() => api.get('/api/users'), []);
  const [f, setF] = useState({ username: '', displayName: '', role: 'cashier', pin: '' });
  const [err, setErr] = useState(null);
  const act = async (type, input, msg) => { setErr(null); try { await api.op(type, input); reload(); app.notify(msg); } catch (x) { setErr(x); } };
  return (
    <div className="card stack">
      <h3>Utilisateurs</h3>
      <Table rows={data || []} cols={[
        { k: 'username', label: 'Identifiant' }, { k: 'display_name', label: 'Nom' }, { k: 'role', label: 'Rôle', render: (u) => ROLE_LABEL[u.role] },
        { k: 'active', label: 'Actif', render: (u) => (u.active ? 'Oui' : 'Non') },
        { k: 'a', label: '', render: (u) => <span className="row gap">
          <button className="btn small" onClick={() => act('user.update', { id: u.id, active: !u.active }, 'Utilisateur mis à jour')}>{u.active ? 'Désactiver' : 'Réactiver'}</button>
          <button className="btn small" onClick={() => { const pin = prompt('Nouveau code PIN (4 à 8 chiffres)'); if (pin) act('user.update', { id: u.id, pin }, 'PIN modifié'); }}>PIN</button>
        </span> },
      ]} />
      <div className="row gap wrap">
        <Field label="Identifiant"><input value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} autoCapitalize="none" /></Field>
        <Field label="Nom affiché"><input value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} /></Field>
        <Field label="Rôle"><select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{Object.entries(ROLE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="PIN"><input type="password" inputMode="numeric" value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value })} /></Field>
        <button className="btn primary" onClick={() => act('user.create', f, 'Utilisateur créé').then(() => setF({ username: '', displayName: '', role: 'cashier', pin: '' }))}>Créer</button>
      </div>
      <ErrorBox error={err} />
    </div>
  );
}

function Backup() {
  const app = useApp();
  const list = useLoad(() => api.get('/api/backups'), []);
  const [pass, setPass] = useState('');
  const [restore, setRestore] = useState({ file: '', passphrase: '' });
  const [out, setOut] = useState(null);
  const [err, setErr] = useState(null);
  const make = async () => { setErr(null); try { const r = await api.post('/api/backup', { passphrase: pass }); setOut({ kind: 'backup', ...r }); setPass(''); list.reload(); } catch (x) { setErr(x); } };
  const doRestore = async () => {
    if (!confirm(`Restaurer ${restore.file} ? Les données actuelles seront remplacées (une copie de sécurité est conservée).`)) return;
    setErr(null);
    try { const r = await api.post('/api/restore', restore); setOut({ kind: 'restore', ...r }); app.refreshStatus(); } catch (x) { setErr(x); }
  };
  return (
    <div className="card stack">
      <h3>Sauvegarde locale chiffrée</h3>
      <p className="muted">Chiffrement AES-256-GCM avec votre phrase de passe (au moins 8 caractères). Conservez-la : sans elle, la sauvegarde est illisible. Copiez régulièrement les fichiers .slbk sur une clé USB.</p>
      <div className="row gap"><input type="password" placeholder="Phrase de passe" value={pass} onChange={(e) => setPass(e.target.value)} /><button className="btn primary" disabled={pass.length < 8} onClick={make}>Créer une sauvegarde</button></div>
      <h4>Restauration vérifiée</h4>
      <div className="row gap wrap">
        <select value={restore.file} onChange={(e) => setRestore({ ...restore, file: e.target.value })}><option value="">Choisir…</option>{(list.data || []).map((b) => <option key={b.file} value={b.file}>{b.file}</option>)}</select>
        <input type="password" placeholder="Phrase de passe" value={restore.passphrase} onChange={(e) => setRestore({ ...restore, passphrase: e.target.value })} />
        <button className="btn" disabled={!restore.file || !restore.passphrase} onClick={doRestore}>Restaurer</button>
      </div>
      <ErrorBox error={err} />
      {out?.kind === 'backup' && <div className="alert ok">Sauvegarde {out.file} créée · {out.manifest.fingerprint.sales} vente(s), {out.manifest.fingerprint.stockUnits} unité(s) en stock.</div>}
      {out?.kind === 'restore' && <div className={`alert ${out.verified ? 'ok' : 'error'}`}>Restauration {out.verified ? 'vérifiée' : 'NON vérifiée'} (intégrité : {out.integrity}) · {out.restored.sales} vente(s), {out.restored.stockUnits} unité(s) en stock, {out.restored.movements} mouvement(s).</div>}
    </div>
  );
}

export default function Settings() {
  const app = useApp();
  const owner = app.user.role === 'owner';
  return (
    <div className="stack">
      <h2>Paramètres</h2>
      <Rate />
      {owner ? <><StoreSettings /><Users /><Backup /></> : <p className="muted">Les autres paramètres, les utilisateurs et les sauvegardes sont réservés au propriétaire.</p>}
    </div>
  );
}
