// Mise en page du reçu thermique 80 mm (42 colonnes en police standard). Partagée par l'aperçu HTML et le PDF.
import { formatMoney } from './money.js';

const W = 42;
const METHOD = { cash: 'Espèces', card: 'Carte', moncash: 'MonCash', natcash: 'NatCash', other: 'Autre' };
const pad = (l, r, w = W) => { l = String(l); r = String(r); const s = Math.max(1, w - l.length - r.length); return (l + ' '.repeat(s) + r).slice(0, Math.max(w, l.length + r.length + 1)); };
const center = (t) => { t = String(t).slice(0, W); const s = Math.floor((W - t.length) / 2); return ' '.repeat(s) + t; };
const wrap = (t) => { const out = []; let s = String(t); while (s.length > W) { out.push(s.slice(0, W)); s = s.slice(W); } out.push(s); return out; };
const fmtDate = (iso) => { const d = new Date(iso); return d.toLocaleString('fr-HT', { timeZone: 'America/Port-au-Prince', dateStyle: 'short', timeStyle: 'short' }); };

export function receiptLines(settings, sale) {
  const L = [];
  const hr = '-'.repeat(W);
  L.push(center(settings.storeName), ...wrap(settings.storeAddress).map(center), center(settings.storePhone), hr);
  L.push(`Reçu : ${sale.receipt_no}`, `Date : ${fmtDate(sale.completed_at || sale.created_at)}`, `Caissier : ${sale.cashier || ''}`);
  if (sale.status !== 'completed') L.push(center(sale.status === 'pending' ? '*** EN ATTENTE DE CONFIRMATION ***' : '*** ANNULÉE ***'));
  L.push(hr);
  for (const l of sale.lines) {
    L.push(...wrap(l.name));
    L.push(pad(`  ${l.qty} x ${formatMoney(l.unit_price_minor, '')}`, formatMoney(l.qty * l.unit_price_minor, '')));
    if (l.discount_minor) L.push(pad('  Remise', `-${formatMoney(l.discount_minor, '')}`));
    for (const s of l.serials || []) L.push(`  IMEI/SN : ${s}`);
  }
  L.push(hr, pad('Sous-total', formatMoney(sale.subtotal_minor)));
  if (sale.discount_minor) L.push(pad('Remise totale', `-${formatMoney(sale.discount_minor)}`));
  const t = sale.tax || {};
  if (t.enabled) L.push(pad(`${t.name} ${t.ratePct} % ${t.inclusive ? '(incluse)' : '(ajoutée)'}`, formatMoney(sale.tax_minor)));
  else L.push('Taxe : non appliquée');
  L.push(pad('TOTAL', formatMoney(sale.total_minor)), hr);
  for (const p of sale.payments.filter((x) => x.kind === 'payment')) {
    L.push(pad(`${METHOD[p.method]}${p.status === 'pending' ? ' (en attente)' : ''}`, formatMoney(p.amount_minor, p.currency)));
    if (p.currency !== 'HTG') L.push(pad(`  Taux 1 USD = ${String(Number(p.rate)).replace('.', ',')} HTG`, `= ${formatMoney(p.amount_htg_minor)}`));
    if (p.reference) L.push(`  Réf. : ${p.reference}`);
  }
  if (sale.change_amount_minor) L.push(pad(`Monnaie rendue (${sale.change_currency})`, formatMoney(sale.change_amount_minor, sale.change_currency)));
  L.push(hr, ...wrap(settings.receiptFooter).map(center), center('Stock Lakay'));
  return L;
}

export function returnReceiptLines(settings, ret) {
  const hr = '-'.repeat(W);
  const L = [center(settings.storeName), hr, `Retour : ${ret.receipt_no}`, `Reçu d'origine : ${ret.sale_receipt_no}`, `Date : ${fmtDate(ret.created_at)}`, hr];
  for (const l of ret.lines) {
    L.push(...wrap(l.name), pad(`  ${l.qty} x ${l.resellable ? 'revendable' : 'non revendable'}`, formatMoney(l.refund_minor, '')));
    for (const s of l.serials) L.push(`  IMEI/SN : ${s}`);
  }
  L.push(hr);
  for (const p of ret.payments) L.push(pad(`Remboursé (${METHOD[p.method]})`, formatMoney(p.amount_minor, p.currency)));
  L.push(hr, center('Stock Lakay'));
  return L;
}
