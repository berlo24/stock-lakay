// Client API. Sur Windows, l'interface est servie par la caisse locale (même origine).
// Sur Android (Capacitor), l'adresse du service de synchronisation est saisie dans « Réglages appareil ».
const LS = window.localStorage;
const isNativeShell = () => !!window.Capacitor?.isNativePlatform?.() || location.protocol === 'capacitor:' || location.protocol === 'file:';

export const config = {
  get baseUrl() { return LS.getItem('sl.baseUrl') || (isNativeShell() ? '' : ''); },
  set baseUrl(v) { LS.setItem('sl.baseUrl', v.replace(/\/$/, '')); },
  get deviceId() {
    let id = LS.getItem('sl.deviceId');
    if (!id && (isNativeShell() || /Android|iPhone/i.test(navigator.userAgent))) { id = 'mobile-' + uuid().slice(0, 8); LS.setItem('sl.deviceId', id); }
    return id || '';
  },
  set deviceId(v) { LS.setItem('sl.deviceId', v); },
  get token() { return LS.getItem('sl.token'); },
  set token(v) { v ? LS.setItem('sl.token', v) : LS.removeItem('sl.token'); },
  get lang() { return LS.getItem('sl.lang') || 'fr'; },
  set lang(v) { LS.setItem('sl.lang', v); },
  needsServer: () => isNativeShell() && !LS.getItem('sl.baseUrl'),
  isMobile: () => isNativeShell() || /Android/i.test(navigator.userAgent) || window.innerWidth < 700,
};

export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export class ApiError extends Error {
  constructor(status, code, message, details) { super(message); this.status = status; this.code = code; this.details = details; }
}

function headers(extra = {}) {
  const h = { 'Content-Type': 'application/json', ...extra };
  if (config.token) h.Authorization = `Bearer ${config.token}`;
  if (config.deviceId) h['X-Device-Id'] = config.deviceId;
  return h;
}

export async function request(method, path, body, extraHeaders) {
  let r;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 20000);
    r = await fetch(config.baseUrl + path, { method, headers: headers(extraHeaders), body: body ? JSON.stringify(body) : undefined, signal: ctrl.signal });
    clearTimeout(t);
  } catch {
    throw new ApiError(0, 'NETWORK', 'Service injoignable (hors ligne)');
  }
  const data = (r.headers.get('content-type') || '').includes('json') ? await r.json() : await r.text();
  if (!r.ok) {
    if (r.status === 401 && path !== '/api/login') { config.token = null; window.dispatchEvent(new Event('sl:logout')); }
    throw new ApiError(r.status, data?.error, data?.message || 'Erreur', data?.details);
  }
  return data;
}

export const api = {
  get: (p) => request('GET', p),
  post: (p, b) => request('POST', p, b),
  /** Écriture métier avec identifiant d'opération unique (anti double encaissement). */
  op: (type, input, opId = uuid()) => request('POST', `/api/ops/${type}`, { input, opId }, { 'Idempotency-Key': opId }),
  url: (p) => `${config.baseUrl}${p}${p.includes('?') ? '&' : '?'}token=${encodeURIComponent(config.token || '')}`,
};

// ---------- File d'attente hors ligne (mobile : comptages d'inventaire) ----------
const QKEY = 'sl.queue';
export const queue = {
  list: () => JSON.parse(LS.getItem(QKEY) || '[]'),
  add(type, input) {
    const item = { opId: uuid(), type, input, createdAt: new Date().toISOString() };
    LS.setItem(QKEY, JSON.stringify([...queue.list(), item]));
    window.dispatchEvent(new Event('sl:queue'));
    return item;
  },
  remove(opId) { LS.setItem(QKEY, JSON.stringify(queue.list().filter((x) => x.opId !== opId))); window.dispatchEvent(new Event('sl:queue')); },
  /** Envoie chaque opération avec son identifiant : un renvoi est reconnu comme doublon par le serveur. */
  async flush() {
    const results = [];
    for (const item of queue.list()) {
      try {
        await api.op(item.type, item.input, item.opId);
        queue.remove(item.opId);
        results.push({ ok: true, item });
      } catch (e) {
        if (e.code === 'NETWORK') break;
        // refus métier : on garde la trace pour le responsable mais on retire de la file
        queue.remove(item.opId);
        results.push({ ok: false, item, error: e.message });
        const rej = JSON.parse(LS.getItem('sl.rejected') || '[]');
        LS.setItem('sl.rejected', JSON.stringify([...rej, { ...item, error: e.message }].slice(-50)));
      }
    }
    return results;
  },
};

// ---------- Instantané de stock pour la consultation hors ligne ----------
export const snapshot = {
  get: () => JSON.parse(LS.getItem('sl.snapshot') || 'null'),
  async refresh() {
    const s = await api.get('/api/snapshot');
    LS.setItem('sl.snapshot', JSON.stringify(s));
    return s;
  },
};

export const money = (minor, cur = 'HTG') => {
  if (minor === null || minor === undefined) return '—';
  const neg = minor < 0; const v = Math.abs(minor);
  const int = Math.floor(v / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${neg ? '-' : ''}${int},${String(v % 100).padStart(2, '0')} ${cur}`;
};
/** Conversion d'affichage uniquement (les calculs officiels sont faits côté métier en décimal exact). */
export const toMinorInput = (s) => {
  const t = String(s || '').replace(/\s/g, '').replace(',', '.');
  if (!/^\d+(\.\d{0,2})?$/.test(t)) return NaN;
  const [i, d = ''] = t.split('.');
  return Number(i) * 100 + Number((d + '00').slice(0, 2));
};
export const htgToUsdDisplay = (htgMinor, rate) => (rate ? Math.round(htgMinor / Number(rate)) : null);
export const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString('fr-HT', { dateStyle: 'short', timeStyle: 'short' }) : '—');
export const fmtRate = (r) => (r ? Number(r).toLocaleString('fr-FR', { maximumFractionDigits: 4 }) : '—');
