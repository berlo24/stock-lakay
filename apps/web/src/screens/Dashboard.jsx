import React, { useState } from 'react';
import { api, money } from '../api.js';
import { useT } from '../i18n.js';
import { useLoad, Table, Field } from '../ui.jsx';

export default function Dashboard() {
  const { t } = useT();
  const today = new Date().toISOString().slice(0, 10);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const { data: d } = useLoad(() => api.get(`/api/dashboard?from=${from}T00:00:00&to=${to}T23:59:59.999`), [from, to]);
  return (
    <div className="stack">
      <div className="row gap wrap">
        <h2>{t('dashboard')}</h2>
        <Field label="Du"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="Au"><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
      </div>
      {d && (
        <>
          <div className="kpis">
            <div className="kpi"><span>{t('netSales')}</span><b>{money(d.netSalesMinor)}</b><small>brut {money(d.grossSalesMinor)} · retours {money(d.refundsMinor)}</small></div>
            <div className="kpi"><span>{t('transactions')}</span><b>{d.transactions}</b><small>{d.returns} retour(s)</small></div>
            <div className="kpi"><span>{t('tax')}</span><b>{money(d.taxMinor)}</b></div>
            {d.grossMarginMinor !== undefined && <div className="kpi"><span>{t('grossMargin')}</span><b>{money(d.grossMarginMinor)}</b><small>{d.grossMarginPct} % · coût historique {money(d.costOfGoodsMinor)}</small></div>}
          </div>
          <div className="two-col">
            <div className="card"><h3>{t('topProducts')}</h3><Table rows={d.topProducts} cols={[{ k: 'name', label: t('product') }, { k: 'qty', label: t('qty'), num: true }, { k: 'r', label: 'CA', num: true, render: (r) => money(r.revenue) }]} /></div>
            <div className="card"><h3>{t('lowStock')}</h3><Table rows={d.lowStock} empty="Aucun" cols={[{ k: 'name', label: t('product') }, { k: 'qty', label: t('stock'), num: true }, { k: 'min_stock', label: 'Min', num: true }]} /></div>
          </div>
        </>
      )}
    </div>
  );
}
