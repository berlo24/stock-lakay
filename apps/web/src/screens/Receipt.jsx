import React from 'react';
import { api } from '../api.js';
import { useT } from '../i18n.js';
import { Modal, useLoad } from '../ui.jsx';

/** Aperçu du reçu 80 mm, impression thermique (fenêtre dédiée) et PDF. */
export function printLines(text) {
  const w = window.open('', '_blank', 'width=420,height=700');
  if (!w) return;
  const esc = text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Reçu</title><style>
    @page { size: 80mm auto; margin: 3mm; } body { margin: 0; } pre { font: 11px/1.25 'Courier New', monospace; width: 72mm; white-space: pre-wrap; }
  </style></head><body><pre>${esc}</pre><script>window.onload=()=>{window.print();}</script></body></html>`);
  w.document.close();
}

export default function Receipt({ kind = 'sales', id, onClose, onNew }) {
  const { t } = useT();
  const { data } = useLoad(() => api.get(`/api/${kind}/${encodeURIComponent(id)}/receipt.txt`), [id]);
  return (
    <Modal title={t('receipt')} onClose={onClose}>
      <pre className="receipt">{data || '…'}</pre>
      <div className="row gap">
        <button className="btn primary big" onClick={() => printLines(data || '')}>🖨️ {t('print')} (80 mm)</button>
        <a className="btn big" href={api.url(`/api/${kind}/${encodeURIComponent(id)}/receipt.pdf`)} target="_blank" rel="noreferrer">📄 {t('pdf')}</a>
        {onNew && <button className="btn big" onClick={onNew}>{t('newSale')}</button>}
      </div>
    </Modal>
  );
}
