import React, { useState } from 'react';
import { api, config } from '../api.js';
import { useT } from '../i18n.js';
import { ErrorBox } from '../ui.jsx';

export default function Login({ onLogin, lang, setLang, reachable, onDevice }) {
  const { t } = useT();
  const [username, setUsername] = useState('');
  const [pin, setPin] = useState('');
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e?.preventDefault();
    setBusy(true); setErr(null);
    try {
      const r = await api.post('/api/login', { username, pin });
      config.token = r.token;
      onLogin(r.user);
    } catch (e) { setErr(e); setPin(''); } finally { setBusy(false); }
  };
  const key = (d) => setPin((p) => (d === '⌫' ? p.slice(0, -1) : p.length < 8 ? p + d : p));
  return (
    <div className="center-page">
      <form className="card login" onSubmit={submit}>
        <div className="logo">🏠</div>
        <h1>{t('appName')}</h1>
        <div className="lang-switch">
          <button type="button" className={lang === 'fr' ? 'active' : ''} onClick={() => setLang('fr')}>Français</button>
          <button type="button" className={lang === 'ht' ? 'active' : ''} onClick={() => setLang('ht')}>Kreyòl</button>
        </div>
        {!reachable && <div className="alert warn">Service local injoignable. Vérifiez que l'application caisse est démarrée ou l'adresse du serveur. <button type="button" className="link" onClick={onDevice}>{t('device')}</button></div>}
        <label className="field"><span>{t('username')}</span><input autoFocus value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none" autoComplete="username" /></label>
        <label className="field"><span>{t('pin')}</span><input type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} autoComplete="current-password" /></label>
        <div className="keypad">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0'].map((d) => <button type="button" key={d} onClick={() => key(d)}>{d}</button>)}
          <button type="submit" className="primary" disabled={busy}>OK</button>
        </div>
        <ErrorBox error={err} />
        <button className="btn primary big" disabled={busy || !username || pin.length < 4}>{t('signIn')}</button>
        <details className="demo"><summary>Comptes de démonstration</summary>
          <ul><li>proprietaire / 1111</li><li>responsable / 2222</li><li>caissier / 3333</li><li>caissier2 / 4444 (mobile)</li></ul>
        </details>
      </form>
    </div>
  );
}
