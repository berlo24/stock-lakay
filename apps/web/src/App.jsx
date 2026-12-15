import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api, config, queue } from './api.js';
import { I18n, makeT, ROLE_LABEL } from './i18n.js';
import { AppCtx } from './ui.jsx';
import Login from './screens/Login.jsx';
import Pos from './screens/Pos.jsx';
import Sales from './screens/Sales.jsx';
import Stock from './screens/Stock.jsx';
import Inventory from './screens/Inventory.jsx';
import Discrepancies from './screens/Discrepancies.jsx';
import Cash from './screens/Cash.jsx';
import Dashboard from './screens/Dashboard.jsx';
import Settings from './screens/Settings.jsx';
import Audit from './screens/Audit.jsx';
import Device from './screens/Device.jsx';

const NAV = [
  { k: 'pos', roles: ['owner', 'manager', 'cashier'], C: Pos, icon: '🛒' },
  { k: 'sales', roles: ['owner', 'manager', 'cashier'], C: Sales, icon: '🧾' },
  { k: 'stock', roles: ['owner', 'manager', 'cashier'], C: Stock, icon: '📦' },
  { k: 'inventory', roles: ['owner', 'manager', 'cashier'], C: Inventory, icon: '🔢' },
  { k: 'discrepancies', roles: ['owner', 'manager'], C: Discrepancies, icon: '⚠️' },
  { k: 'cash', roles: ['owner', 'manager', 'cashier'], C: Cash, icon: '💵' },
  { k: 'dashboard', roles: ['owner', 'manager'], C: Dashboard, icon: '📊' },
  { k: 'settings', roles: ['owner', 'manager'], C: Settings, icon: '⚙️' },
  { k: 'audit', roles: ['owner', 'manager'], C: Audit, icon: '📜' },
  { k: 'device', roles: ['owner', 'manager', 'cashier'], C: Device, icon: '📱' },
];

export default function App() {
  const [lang, setLang] = useState(config.lang);
  const [user, setUser] = useState(null);
  const [status, setStatus] = useState(null);
  const [reachable, setReachable] = useState(true);
  const [screen, setScreen] = useState(config.isMobile() ? 'inventory' : 'pos');
  const [queued, setQueued] = useState(queue.list().length);
  const [toast, setToast] = useState(null);
  const t = useMemo(() => makeT(lang), [lang]);

  const refreshStatus = useCallback(async () => {
    try {
      const s = await api.get('/api/status');
      setStatus(s); setReachable(true);
      if (queue.list().length) { await queue.flush(); setQueued(queue.list().length); }
      return s;
    } catch { setReachable(false); return null; }
  }, []);

  useEffect(() => {
    if (config.needsServer()) { setScreen('device'); return; }
    refreshStatus();
    if (config.token) api.get('/api/me').then(setUser).catch(() => {});
    const i = setInterval(refreshStatus, 5000);
    const out = () => setUser(null);
    const q = () => setQueued(queue.list().length);
    window.addEventListener('sl:logout', out);
    window.addEventListener('sl:queue', q);
    window.addEventListener('online', refreshStatus);
    return () => { clearInterval(i); window.removeEventListener('sl:logout', out); window.removeEventListener('sl:queue', q); window.removeEventListener('online', refreshStatus); };
  }, [refreshStatus]);

  const notify = (msg, kind = 'ok') => { setToast({ msg, kind }); setTimeout(() => setToast(null), 4000); };
  const changeLang = (l) => { config.lang = l; setLang(l); };
  const logout = async () => { try { await api.post('/api/logout'); } catch {} config.token = null; setUser(null); };

  // État de connexion affiché : pour la caisse Windows = lien caisse→hub ; pour le mobile = lien mobile→hub.
  const online = reachable && (status ? status.online : false);
  const pending = (status?.pendingOps || 0) + queued;
  const canSell = reachable && (status?.mode === 'hub' || status?.online || status?.isOfflineSaleDevice);
  const ctx = { user, status, online, reachable, canSell, refreshStatus, notify, setScreen, lang, t };

  if (screen === 'device' && !user) return <I18n.Provider value={{ lang, t }}><AppCtx.Provider value={ctx}><div className="center-page"><Device standalone onDone={() => { setScreen('pos'); refreshStatus(); }} /></div></AppCtx.Provider></I18n.Provider>;
  if (!user) return <I18n.Provider value={{ lang, t }}><AppCtx.Provider value={ctx}><Login onLogin={(u) => { setUser(u); refreshStatus(); }} lang={lang} setLang={changeLang} reachable={reachable} onDevice={() => setScreen('device')} /></AppCtx.Provider></I18n.Provider>;

  const items = NAV.filter((n) => n.roles.includes(user.role));
  const Current = (items.find((n) => n.k === screen) || items[0]).C;
  return (
    <I18n.Provider value={{ lang, t }}>
      <AppCtx.Provider value={ctx}>
        <div className="layout">
          <header className="topbar">
            <div className="brand">🏠 {status?.storeName || t('appName')}</div>
            <button className={`sync ${online ? 'on' : 'off'}`} onClick={async () => { if (status?.mode === 'register') await api.post('/api/sync/now').catch(() => {}); await refreshStatus(); }} title={t('syncNow')}>
              <span className="dot" />{online ? t('online') : t('offline')} · {pending} {t('pendingOps')}
              {status?.lastSyncAt && <small> · {t('lastSync')} {new Date(status.lastSyncAt).toLocaleTimeString('fr-HT', { hour: '2-digit', minute: '2-digit' })}</small>}
            </button>
            <div className="who">
              <select value={lang} onChange={(e) => changeLang(e.target.value)} aria-label={t('language')}><option value="fr">FR</option><option value="ht">KR</option></select>
              <span>{user.displayName} · {ROLE_LABEL[user.role]}</span>
              <button className="btn ghost" onClick={logout}>{t('logout')}</button>
            </div>
          </header>
          <nav className="nav">
            {items.map((n) => <button key={n.k} className={n.C === Current ? 'active' : ''} onClick={() => setScreen(n.k)}><span>{n.icon}</span>{t(n.k)}</button>)}
          </nav>
          <main className="main"><Current /></main>
          {toast && <div className={`toast ${toast.kind}`}>{toast.msg}</div>}
        </div>
      </AppCtx.Provider>
    </I18n.Provider>
  );
}
