import { fail } from '../errors.js';
import { uuid } from '../ids.js';
import { can } from '../permissions.js';
import { toMinor, CURRENCIES } from '../money.js';

/** Synthèse d'une session : espèces attendues par devise et paiements électroniques séparés. */
export function cashSummary(db, sessionId) {
  const s = db.prepare('SELECT * FROM cash_sessions WHERE id=?').get(sessionId);
  if (!s) fail('NOT_FOUND', 'Session de caisse introuvable');
  const opening = JSON.parse(s.opening_json);
  const expected = {};
  const cashIn = {}, cashOut = {};
  for (const c of CURRENCIES) { expected[c] = opening[c] || 0; cashIn[c] = 0; cashOut[c] = 0; }
  const rows = db.prepare("SELECT direction, method, currency, kind, status, SUM(amount_minor) amt, SUM(amount_htg_minor) htg, COUNT(*) n FROM payments WHERE cash_session_id=? GROUP BY direction, method, currency, kind, status").all(sessionId);
  const electronic = {}, pendingElectronic = {};
  for (const r of rows) {
    if (r.method === 'cash' && r.status === 'confirmed') {
      expected[r.currency] += r.direction === 'in' ? r.amt : -r.amt;
      (r.direction === 'in' ? cashIn : cashOut)[r.currency] += r.amt;
    } else if (r.method !== 'cash') {
      const tgt = r.status === 'confirmed' ? electronic : pendingElectronic;
      const k = `${r.method}:${r.currency}`;
      tgt[k] = (tgt[k] || 0) + (r.direction === 'in' ? r.amt : -r.amt);
    }
  }
  const sales = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(total_minor),0) t FROM sales WHERE cash_session_id=? AND status='completed'").get(sessionId);
  const refunds = db.prepare('SELECT COUNT(*) n, COALESCE(SUM(refund_htg_minor),0) t FROM returns WHERE cash_session_id=?').get(sessionId);
  const pendingSales = db.prepare("SELECT COUNT(*) n FROM sales WHERE cash_session_id=? AND status='pending'").get(sessionId).n;
  return { session: s, opening, expected, cashIn, cashOut, electronic, pendingElectronic, salesCount: sales.n, salesTotalMinor: sales.t, refundsCount: refunds.n, refundsTotalMinor: refunds.t, pendingSales };
}

export const cashHandlers = {
  'cash.open': {
    prepare(ctx, input) {
      ctx.assert('cash.open');
      const open = ctx.db.prepare("SELECT id FROM cash_sessions WHERE status='open' AND device_id=?").get(ctx.deviceId);
      if (open) fail('VALIDATION', 'Une session de caisse est déjà ouverte sur cet appareil');
      const opening = {};
      for (const c of CURRENCIES) opening[c] = input.opening?.[c] ? toMinor(input.opening[c]) : 0;
      if (Object.values(opening).some((v) => v < 0)) fail('VALIDATION', 'Fonds de départ invalide');
      return { id: input.id || uuid(), opening };
    },
    apply(ctx, p) {
      ctx.db.prepare("INSERT INTO cash_sessions (id,store_id,device_id,user_id,opened_at,opening_json,status) VALUES (?,?,?,?,?,?,'open')")
        .run(p.id, ctx.storeId, ctx.deviceId, ctx.user.id, ctx.at, JSON.stringify(p.opening));
      ctx.audit('cash.open', p);
      return { id: p.id };
    },
  },

  'cash.close': {
    prepare(ctx, input) {
      ctx.assert('cash.close');
      const s = ctx.db.prepare("SELECT * FROM cash_sessions WHERE id=?").get(input.sessionId);
      if (!s || s.status !== 'open') fail('VALIDATION', 'Session introuvable ou déjà clôturée');
      if (s.user_id !== ctx.user.id && !can(ctx.user, 'cash.any_session')) fail('FORBIDDEN', 'Seul le caissier de la session ou un responsable peut clôturer');
      const sum = cashSummary(ctx.db, s.id);
      const counted = {}, diff = {};
      for (const c of CURRENCIES) {
        if (input.counted?.[c] === undefined || input.counted[c] === '') fail('VALIDATION', `Montant compté en ${c} requis`);
        counted[c] = toMinor(input.counted[c]);
        diff[c] = counted[c] - sum.expected[c];
      }
      return { sessionId: s.id, expected: sum.expected, counted, diff, electronic: sum.electronic, pendingElectronic: sum.pendingElectronic, note: input.note || null };
    },
    apply(ctx, p) {
      ctx.db.prepare("UPDATE cash_sessions SET status='closed', closed_at=?, closed_by=?, expected_json=?, counted_json=?, diff_json=?, electronic_json=?, note=? WHERE id=?")
        .run(ctx.at, ctx.user.id, JSON.stringify(p.expected), JSON.stringify(p.counted), JSON.stringify(p.diff), JSON.stringify({ confirmed: p.electronic, pending: p.pendingElectronic }), p.note, p.sessionId);
      const hasDiff = Object.values(p.diff).some((v) => v !== 0);
      if (hasDiff) ctx.discrepancy('cash_diff', null, p.sessionId, { expected: p.expected, counted: p.counted, diff: p.diff, note: p.note });
      ctx.audit('cash.close', { sessionId: p.sessionId, diff: p.diff, hasDiff });
      return { sessionId: p.sessionId, expected: p.expected, counted: p.counted, diff: p.diff, electronic: p.electronic, pendingElectronic: p.pendingElectronic };
    },
  },
};
