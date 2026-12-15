import React, { createContext, useContext, useEffect, useState } from 'react';

export const AppCtx = createContext(null);
export const useApp = () => useContext(AppCtx);

export function Modal({ title, onClose, children, wide }) {
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="modal-bg" onClick={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-label={title}>
        <div className="modal-head"><h2>{title}</h2>{onClose && <button className="btn ghost" onClick={onClose} aria-label="Fermer">✕</button>}</div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function Field({ label, children, hint }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

export function ErrorBox({ error }) {
  if (!error) return null;
  return <div className="alert error" role="alert">{error.message || String(error)}</div>;
}

/** Charge des données avec rechargement manuel. */
export function useLoad(fn, deps = []) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true }));
    fn().then((data) => alive && setState({ data, error: null, loading: false }), (error) => alive && setState({ data: null, error, loading: false }));
    return () => { alive = false; };
  }, [...deps, n]);
  return { ...state, reload: () => setN((x) => x + 1) };
}

export function Busy({ on }) { return on ? <div className="muted">Chargement…</div> : null; }

export function Table({ cols, rows, empty = 'Aucune donnée', onRow }) {
  if (!rows?.length) return <div className="muted pad">{empty}</div>;
  return (
    <div className="table-wrap">
      <table>
        <thead><tr>{cols.map((c) => <th key={c.k} className={c.num ? 'num' : ''}>{c.label}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id || i} onClick={onRow ? () => onRow(r) : undefined} className={onRow ? 'click' : ''}>
              {cols.map((c) => <td key={c.k} className={c.num ? 'num' : ''}>{c.render ? c.render(r) : r[c.k]}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Scan caméra via l'API BarcodeDetector (Chrome Android). Les lecteurs USB/Bluetooth fonctionnent comme un clavier. */
export function CameraScan({ onCode }) {
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState(null);
  const videoRef = React.useRef();
  useEffect(() => {
    if (!open) return;
    let stream, timer, stopped = false;
    (async () => {
      try {
        const det = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'code_128', 'code_39', 'qr_code', 'upc_a'] });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        const tick = async () => {
          if (stopped) return;
          const codes = await det.detect(videoRef.current).catch(() => []);
          if (codes[0]) { onCode(codes[0].rawValue); setOpen(false); return; }
          timer = setTimeout(tick, 250);
        };
        tick();
      } catch (e) { setErr(e); }
    })();
    return () => { stopped = true; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, [open]);
  if (!('BarcodeDetector' in window)) return null;
  return (
    <>
      <button type="button" className="btn" onClick={() => { setErr(null); setOpen(true); }} aria-label="Scanner avec la caméra">📷</button>
      {open && <Modal title="Scanner" onClose={() => setOpen(false)}><video ref={videoRef} playsInline muted style={{ width: '100%', borderRadius: 12 }} /><ErrorBox error={err} /></Modal>}
    </>
  );
}
