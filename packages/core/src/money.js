// Calcul décimal exact : les montants sont stockés en unités mineures entières
// (centimes HTG, cents USD) et les taux de change en chaînes décimales.
import Decimal from 'decimal.js';

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export const CURRENCIES = ['HTG', 'USD'];
export const REFERENCE_CURRENCY = 'HTG';

/** "1 500,50" | "1500.5" | 1500.5 -> 150050 (unités mineures). */
export function toMinor(value) {
  if (value === null || value === undefined || value === '') throw new Error('Montant manquant');
  const s = String(value).replace(/\s/g, '').replace(',', '.');
  const d = new Decimal(s);
  if (!d.isFinite()) throw new Error(`Montant invalide : ${value}`);
  const m = d.times(100);
  if (!m.isInteger()) throw new Error(`Montant avec plus de 2 décimales : ${value}`);
  return m.toNumber();
}

export function fromMinor(minor) {
  return new Decimal(minor).dividedBy(100).toFixed(2);
}

export function formatMoney(minor, currency = 'HTG') {
  const neg = minor < 0;
  const [int, dec] = new Decimal(Math.abs(minor)).dividedBy(100).toFixed(2).split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${neg ? '-' : ''}${grouped},${dec} ${currency}`;
}

export function normalizeRate(rate) {
  const d = new Decimal(String(rate).replace(',', '.'));
  if (!d.isFinite() || d.lte(0)) throw new Error(`Taux de change invalide : ${rate}`);
  return d.toFixed(4);
}

/** Convertit un montant mineur d'une devise vers HTG (mineur) avec le taux HTG pour 1 USD. */
export function toHtgMinor(amountMinor, currency, rate) {
  if (currency === 'HTG') return amountMinor;
  if (currency !== 'USD') throw new Error(`Devise non prise en charge : ${currency}`);
  if (!rate) throw new Error('Taux de change requis pour un paiement en USD');
  return new Decimal(amountMinor).times(new Decimal(rate)).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
}

/** Convertit un montant HTG mineur vers une devise (mineur). */
export function fromHtgMinor(htgMinor, currency, rate, rounding = Decimal.ROUND_HALF_UP) {
  if (currency === 'HTG') return htgMinor;
  if (currency !== 'USD') throw new Error(`Devise non prise en charge : ${currency}`);
  return new Decimal(htgMinor).dividedBy(new Decimal(rate)).toDecimalPlaces(0, rounding).toNumber();
}

/** Part proportionnelle exacte : total * num / den arrondi au centime. */
export function prorate(totalMinor, num, den) {
  return new Decimal(totalMinor).times(num).dividedBy(den).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
}

export function percentOf(minor, pct) {
  return new Decimal(minor).times(new Decimal(String(pct))).dividedBy(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
}

/** Taxe : si incluse, extrait la taxe du total TTC ; sinon calcule la taxe à ajouter. */
export function computeTax(amountMinor, ratePct, inclusive) {
  const r = new Decimal(String(ratePct || 0));
  if (r.isZero()) return { tax: 0, net: amountMinor, total: amountMinor };
  if (inclusive) {
    const net = new Decimal(amountMinor).dividedBy(r.dividedBy(100).plus(1)).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
    return { tax: amountMinor - net, net, total: amountMinor };
  }
  const tax = new Decimal(amountMinor).times(r).dividedBy(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
  return { tax, net: amountMinor, total: amountMinor + tax };
}

export { Decimal };
