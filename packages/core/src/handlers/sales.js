import { fail } from '../errors.js';
import { uuid } from '../ids.js';
import { can } from '../permissions.js';
import { toMinor, toHtgMinor, fromHtgMinor, computeTax, prorate, Decimal } from '../money.js';

const METHODS = ['cash', 'card', 'moncash', 'natcash', 'other'];

export function openSessionFor(ctx, deviceId) {
  return ctx.db.prepare("SELECT * FROM cash_sessions WHERE status='open' AND device_id=? ORDER BY opened_at DESC LIMIT 1").get(deviceId);
}

function requireSession(ctx, input) {
  const s = input.cashSessionId
    ? ctx.db.prepare("SELECT * FROM cash_sessions WHERE id=? AND status='open'").get(input.cashSessionId)
    : openSessionFor(ctx, ctx.deviceId);
  if (!s) fail('NO_CASH_SESSION', "Aucune session de caisse ouverte sur cet appareil. Ouvrez la caisse avec un fonds de départ.");
  if (s.user_id !== ctx.user.id && !can(ctx.user, 'cash.any_session')) fail('FORBIDDEN', "Cette session de caisse appartient à un autre caissier");
  return s;
}

/** Répartit un total entre des poids entiers (méthode du plus fort reste), somme exacte garantie. */
export function allocate(total, weights) {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum === 0) return weights.map((_, i) => (i === 0 ? total : 0));
  const raw = weights.map((w) => new Decimal(total).times(w).dividedBy(sum));
  const base = raw.map((r) => r.floor().toNumber());
  let rest = total - base.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r.minus(r.floor()).toNumber(), i]).sort((a, b) => b[0] - a[0]);
  for (let k = 0; k < order.length && rest > 0; k++, rest--) base[order[k][1]]++;
  return base;
}

function normalizeSerials(list) {
  const out = (list || []).map((s) => String(s).trim()).filter(Boolean);
  if (new Set(out).size !== out.length) fail('VALIDATION', 'Numéro de série / IMEI en double dans le panier');
  return out;
}

function checkSerialsAvailable(ctx, productId, serials) {
  for (const s of serials) {
    const r = ctx.db.prepare('SELECT status, product_id FROM serials WHERE serial=?').get(s);
    if (!r || r.product_id !== productId) fail('SERIAL_UNAVAILABLE', `Le numéro ${s} n'existe pas pour ce produit`);
    if (r.status !== 'in_stock') fail('SERIAL_UNAVAILABLE', `Le numéro ${s} n'est pas disponible (statut : ${r.status === 'sold' ? 'déjà vendu' : r.status}). Vente bloquée.`);
  }
}

function normalizePayments(ctx, list, rate) {
  if (!list?.length) fail('VALIDATION', 'Au moins un paiement est requis');
  return list.map((p) => {
    if (!METHODS.includes(p.method)) fail('VALIDATION', `Mode de paiement invalide : ${p.method}`);
    const currency = p.currency || 'HTG';
    if (!['HTG', 'USD'].includes(currency)) fail('VALIDATION', `Devise invalide : ${currency}`);
    if (currency === 'USD' && !rate) fail('NO_RATE', "Aucun taux de change n'est défini. Le responsable doit saisir le taux du jour.");
    const amountMinor = p.amountMinor ?? toMinor(p.amount);
    if (!(amountMinor > 0)) fail('VALIDATION', 'Montant de paiement invalide');
    const status = p.method === 'cash' || p.confirmed ? 'confirmed' : 'pending';
    return {
      id: p.id || uuid(), method: p.method, currency, amountMinor,
      rate: currency === 'USD' ? rate : null, amountHtgMinor: toHtgMinor(amountMinor, currency, rate),
      status, reference: p.reference || null,
    };
  });
}

export function completeSale(ctx, saleId) {
  const lines = ctx.db.prepare('SELECT * FROM sale_lines WHERE sale_id=?').all(saleId);
  for (const l of lines) {
    const serials = JSON.parse(l.serials_json);
    for (const s of serials) {
      const r = ctx.db.prepare('SELECT id, status, product_id FROM serials WHERE serial=?').get(s);
      if (!r || r.status !== 'in_stock' || r.product_id !== l.product_id) {
        if (!ctx.replicated) fail('SERIAL_UNAVAILABLE', `Le numéro ${s} n'est pas disponible. Vente bloquée.`);
        ctx.discrepancy('serial_conflict', l.product_id, saleId, { serial: s, previousStatus: r?.status || 'inconnu', note: 'IMEI vendu sur deux appareils : à vérifier' });
      }
      if (r) ctx.db.prepare("UPDATE serials SET status='sold', sale_line_id=?, updated_at=? WHERE id=?").run(l.id, ctx.at, r.id);
      else ctx.db.prepare("INSERT INTO serials (id,product_id,serial,status,sale_line_id,updated_at) VALUES (?,?,?,'sold',?,?)").run(`${ctx.opId}:${s}`, l.product_id, s, l.id, ctx.at);
    }
    ctx.move({ productId: l.product_id, type: 'sale', qty: -l.qty, unitCost: l.unit_cost_minor, reason: 'Vente', refType: 'sale', refId: saleId, serials: serials.length ? serials : null });
  }
  ctx.db.prepare("UPDATE sales SET status='completed', completed_at=? WHERE id=?").run(ctx.at, saleId);
}

export const salesHandlers = {
  'sale.create': {
    prepare(ctx, input) {
      ctx.assert('sale.create');
      const s = ctx.settings;
      const st = ctx.store;
      if (st.mode === 'register' && !st.isOnline() && s.offlineSaleDeviceId !== ctx.deviceId) {
        fail('OFFLINE_NOT_ALLOWED', "Hors ligne : seule la caisse principale peut finaliser des ventes. Reconnectez cet appareil au service de synchronisation.");
      }
      const session = requireSession(ctx, input);
      if (!input.lines?.length) fail('VALIDATION', 'Le panier est vide');

      const need = new Map();
      const lines = input.lines.map((l) => {
        const p = ctx.db.prepare('SELECT * FROM products WHERE id=? AND active=1').get(l.productId);
        if (!p) fail('NOT_FOUND', 'Produit introuvable ou inactif');
        const qty = Number(l.qty);
        if (!Number.isInteger(qty) || qty <= 0) fail('VALIDATION', `Quantité invalide pour « ${p.name} »`);
        const gross = p.price_minor * qty;
        let discount = 0;
        if (l.discountPct) discount = new Decimal(gross).times(String(l.discountPct)).dividedBy(100).toDecimalPlaces(0).toNumber();
        else if (l.discount) discount = toMinor(l.discount);
        if (discount < 0 || discount > gross) fail('VALIDATION', 'Remise de ligne invalide');
        const serials = p.serialized ? normalizeSerials(l.serials) : [];
        if (p.serialized) {
          if (serials.length !== qty) fail('SERIAL_REQUIRED', `« ${p.name} » : un IMEI / numéro de série disponible est exigé pour chaque unité (${qty} requis, ${serials.length} saisi(s))`);
          checkSerialsAvailable(ctx, p.id, serials);
        }
        need.set(p.id, (need.get(p.id) || 0) + qty);
        return { id: l.id || uuid(), productId: p.id, name: p.name, sku: p.sku, qty, unitPriceMinor: p.price_minor, gross, discountMinor: discount, unitCostMinor: p.cost_minor, serials };
      });
      const allSerials = lines.flatMap((l) => l.serials);
      if (new Set(allSerials).size !== allSerials.length) fail('VALIDATION', 'Un même IMEI apparaît deux fois dans le panier');
      for (const [pid, q] of need) {
        const avail = ctx.qty(pid);
        if (avail < q) {
          const name = lines.find((l) => l.productId === pid).name;
          fail('NEGATIVE_STOCK', `Stock insuffisant pour « ${name} » : disponible ${avail}, demandé ${q}. Vente bloquée.`, { productId: pid, available: avail, requested: q });
        }
      }

      const subtotal = lines.reduce((a, l) => a + l.gross, 0);
      const cartDiscount = input.cartDiscount ? toMinor(input.cartDiscount) : 0;
      const lineDiscounts = lines.reduce((a, l) => a + l.discountMinor, 0);
      const discountTotal = lineDiscounts + cartDiscount;
      if (discountTotal > subtotal || cartDiscount < 0) fail('VALIDATION', 'Remise supérieure au montant');
      let approvedBy = null;
      if (discountTotal > 0) {
        ctx.assert('sale.discount');
        const pct = new Decimal(discountTotal).times(100).dividedBy(subtotal);
        const limit = (u) => (u.role === 'owner' ? new Decimal(100) : new Decimal(u.role === 'manager' ? s.managerMaxDiscountPct : s.cashierMaxDiscountPct));
        if (pct.gt(limit(ctx.user))) {
          if (!input.approver) fail('DISCOUNT_APPROVAL', `Remise de ${pct.toFixed(1)} % : autorisation d'un responsable requise`);
          const ap = st.verifyApprover(input.approver, 'sale.discount.approve');
          if (pct.gt(limit(ap))) fail('FORBIDDEN', `Remise de ${pct.toFixed(1)} % supérieure à la limite autorisée`);
          approvedBy = ap.id;
        }
      }
      const net = subtotal - discountTotal;
      const tax = s.tax?.enabled ? computeTax(net, s.tax.ratePct, s.tax.inclusive) : { tax: 0, net, total: net };
      const totals = allocate(tax.total, lines.map((l) => l.gross - l.discountMinor));
      lines.forEach((l, i) => { l.lineTotalMinor = totals[i]; });
      // la remise panier est répartie sur les lignes pour des retours exacts
      const cartAlloc = allocate(cartDiscount, lines.map((l) => l.gross - l.discountMinor));
      lines.forEach((l, i) => { l.discountMinor += cartAlloc[i]; });

      const rate = st.currentRate()?.rate || null;
      const payments = normalizePayments(ctx, input.payments, rate);
      const paid = payments.reduce((a, p) => a + p.amountHtgMinor, 0);
      if (paid < tax.total) fail('INSUFFICIENT_PAYMENT', `Paiement insuffisant : reçu ${paid / 100} HTG sur ${tax.total / 100} HTG`);
      const change = paid - tax.total;
      const cashIn = payments.filter((p) => p.method === 'cash').reduce((a, p) => a + p.amountHtgMinor, 0);
      if (change > cashIn) fail('VALIDATION', 'Trop-perçu sur un paiement électronique : la monnaie ne peut être rendue que sur les espèces');
      const changeCurrency = input.changeCurrency || 'HTG';
      if (changeCurrency === 'USD' && !rate) fail('NO_RATE', 'Taux de change requis pour rendre la monnaie en USD');
      const changeAmountMinor = change > 0 ? fromHtgMinor(change, changeCurrency, rate, Decimal.ROUND_DOWN) : 0;
      const status = payments.some((p) => p.status === 'pending') ? 'pending' : 'completed';

      return {
        id: input.id || uuid(), receiptNo: st.nextReceiptNo('V'), cashSessionId: session.id, status,
        lines, subtotalMinor: subtotal, discountMinor: discountTotal, taxMinor: tax.tax, totalMinor: tax.total,
        tax: { ...(s.tax || {}), netMinor: tax.net }, rate, payments, paidHtgMinor: paid, changeHtgMinor: change,
        changeCurrency, changeAmountMinor, changePaymentId: uuid(), approvedBy,
      };
    },
    apply(ctx, p) {
      const db = ctx.db;
      db.prepare(`INSERT INTO sales (id,receipt_no,store_id,cash_session_id,user_id,device_id,status,subtotal_minor,discount_minor,tax_minor,total_minor,tax_json,rate,
        paid_htg_minor,change_htg_minor,change_currency,change_amount_minor,discount_approved_by,created_at) VALUES (?,?,?,?,?,?,'pending',?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(p.id, p.receiptNo, ctx.storeId, p.cashSessionId, ctx.user.id, ctx.deviceId, p.subtotalMinor, p.discountMinor, p.taxMinor, p.totalMinor,
          JSON.stringify(p.tax), p.rate, p.paidHtgMinor, p.changeHtgMinor, p.changeCurrency, p.changeAmountMinor, p.approvedBy, ctx.at);
      const li = db.prepare(`INSERT INTO sale_lines (id,sale_id,product_id,name,sku,qty,unit_price_minor,discount_minor,line_total_minor,unit_cost_minor,serials_json) VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
      for (const l of p.lines) li.run(l.id, p.id, l.productId, l.name, l.sku, l.qty, l.unitPriceMinor, l.discountMinor, l.lineTotalMinor, l.unitCostMinor, JSON.stringify(l.serials));
      const pi = db.prepare(`INSERT INTO payments (id,sale_id,cash_session_id,direction,method,currency,amount_minor,rate,amount_htg_minor,status,reference,kind,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
      for (const x of p.payments) pi.run(x.id, p.id, p.cashSessionId, 'in', x.method, x.currency, x.amountMinor, x.rate, x.amountHtgMinor, x.status, x.reference, 'payment', ctx.at);
      if (p.changeAmountMinor > 0) {
        pi.run(p.changePaymentId, p.id, p.cashSessionId, 'out', 'cash', p.changeCurrency, p.changeAmountMinor, p.changeCurrency === 'USD' ? p.rate : null,
          toHtgMinor(p.changeAmountMinor, p.changeCurrency, p.rate), 'confirmed', null, 'change', ctx.at);
      }
      if (p.status === 'completed') completeSale(ctx, p.id);
      if (p.approvedBy) ctx.audit('sale.discount_approved', { saleId: p.id, approvedBy: p.approvedBy, discountMinor: p.discountMinor });
      ctx.audit('sale.create', { saleId: p.id, receiptNo: p.receiptNo, totalMinor: p.totalMinor, status: p.status });
      return { id: p.id, receiptNo: p.receiptNo, status: p.status, totalMinor: p.totalMinor, changeHtgMinor: p.changeHtgMinor, changeCurrency: p.changeCurrency, changeAmountMinor: p.changeAmountMinor };
    },
  },

  /** Confirmation par le caissier d'un paiement carte / MonCash / NatCash resté en attente. */
  'sale.confirmPayment': {
    prepare(ctx, input) {
      ctx.assert('sale.create');
      const sale = ctx.db.prepare('SELECT * FROM sales WHERE id=?').get(input.saleId);
      if (!sale) fail('NOT_FOUND', 'Vente introuvable');
      if (sale.status !== 'pending') fail('VALIDATION', "Cette vente n'est pas en attente");
      const pending = ctx.db.prepare("SELECT id FROM payments WHERE sale_id=? AND status='pending'").all(sale.id).map((r) => r.id);
      const ids = input.paymentIds?.length ? input.paymentIds.filter((i) => pending.includes(i)) : pending;
      if (!ids.length) fail('VALIDATION', 'Aucun paiement en attente à confirmer');
      return { saleId: sale.id, paymentIds: ids, reference: input.reference || null };
    },
    apply(ctx, p) {
      for (const id of p.paymentIds) ctx.db.prepare("UPDATE payments SET status='confirmed', reference=COALESCE(?,reference) WHERE id=?").run(p.reference, id);
      const left = ctx.db.prepare("SELECT COUNT(*) n FROM payments WHERE sale_id=? AND status='pending'").get(p.saleId).n;
      const sale = ctx.db.prepare('SELECT status FROM sales WHERE id=?').get(p.saleId);
      if (left === 0 && sale.status === 'pending') completeSale(ctx, p.saleId);
      ctx.audit('sale.confirm_payment', p);
      return { saleId: p.saleId, status: left === 0 ? 'completed' : 'pending' };
    },
  },

  'sale.cancelPending': {
    prepare(ctx, input) {
      ctx.assert('sale.create');
      const sale = ctx.db.prepare('SELECT * FROM sales WHERE id=?').get(input.saleId);
      if (!sale || sale.status !== 'pending') fail('VALIDATION', 'Seule une vente en attente peut être annulée');
      const cash = ctx.db.prepare("SELECT currency, SUM(CASE direction WHEN 'in' THEN amount_minor ELSE -amount_minor END) amt FROM payments WHERE sale_id=? AND method='cash' AND status='confirmed' GROUP BY currency").all(sale.id);
      return { saleId: sale.id, refunds: cash.filter((c) => c.amt > 0).map((c) => ({ id: uuid(), currency: c.currency, amountMinor: c.amt })), reason: input.reason || 'Paiement non confirmé' };
    },
    apply(ctx, p) {
      const sale = ctx.db.prepare('SELECT * FROM sales WHERE id=?').get(p.saleId);
      ctx.db.prepare("UPDATE sales SET status='cancelled' WHERE id=?").run(p.saleId);
      ctx.db.prepare("DELETE FROM payments WHERE sale_id=? AND status='pending'").run(p.saleId);
      for (const r of p.refunds) {
        ctx.db.prepare(`INSERT INTO payments (id,sale_id,cash_session_id,direction,method,currency,amount_minor,rate,amount_htg_minor,status,kind,created_at) VALUES (?,?,?,'out','cash',?,?,?,?,'confirmed','cancel',?)`)
          .run(r.id, p.saleId, sale.cash_session_id, r.currency, r.amountMinor, r.currency === 'USD' ? sale.rate : null, toHtgMinor(r.amountMinor, r.currency, sale.rate), ctx.at);
      }
      ctx.audit('sale.cancel_pending', p);
      return { saleId: p.saleId, status: 'cancelled' };
    },
  },

  /** Retour rattaché au reçu d'origine. */
  'return.create': {
    prepare(ctx, input) {
      const st = ctx.store;
      let approvedBy = null;
      if (!can(ctx.user, 'sale.return')) {
        if (!input.approver) fail('RETURN_APPROVAL', "Retour : autorisation d'un responsable requise");
        approvedBy = st.verifyApprover(input.approver, 'sale.return').id;
      }
      const sale = input.saleId
        ? ctx.db.prepare('SELECT * FROM sales WHERE id=?').get(input.saleId)
        : ctx.db.prepare('SELECT * FROM sales WHERE receipt_no=?').get(String(input.receiptNo || '').trim());
      if (!sale) fail('NOT_FOUND', 'Reçu introuvable');
      if (sale.status !== 'completed') fail('VALIDATION', "Seule une vente finalisée peut faire l'objet d'un retour");
      if (!input.lines?.length) fail('VALIDATION', 'Aucun article à retourner');
      const lines = input.lines.map((r) => {
        const l = ctx.db.prepare('SELECT * FROM sale_lines WHERE id=? AND sale_id=?').get(r.saleLineId, sale.id);
        if (!l) fail('NOT_FOUND', "Cet article ne figure pas sur le reçu d'origine");
        const qty = Number(r.qty);
        if (!Number.isInteger(qty) || qty <= 0) fail('VALIDATION', 'Quantité de retour invalide');
        const prev = ctx.db.prepare('SELECT COALESCE(SUM(qty),0) q FROM return_lines WHERE sale_line_id=?').get(l.id).q;
        if (prev + qty > l.qty) fail('RETURN_EXCEEDS', `Retour refusé : « ${l.name} » vendu ${l.qty}, déjà retourné ${prev}, demandé ${qty}`);
        const sold = JSON.parse(l.serials_json);
        let serials = [];
        if (sold.length) {
          serials = normalizeSerials(r.serials);
          if (serials.length !== qty) fail('SERIAL_REQUIRED', `Indiquez le(s) ${qty} IMEI retourné(s)`);
          for (const s of serials) {
            if (!sold.includes(s)) fail('VALIDATION', `Le numéro ${s} ne figure pas sur ce reçu`);
            const row = ctx.db.prepare('SELECT status FROM serials WHERE serial=?').get(s);
            if (row?.status !== 'sold') fail('VALIDATION', `Le numéro ${s} a déjà été retourné`);
          }
        }
        const refund = prorate(l.line_total_minor, prev + qty, l.qty) - prorate(l.line_total_minor, prev, l.qty);
        return { id: uuid(), saleLineId: l.id, productId: l.product_id, qty, resellable: !!r.resellable, serials, refundMinor: refund, unitCostMinor: l.unit_cost_minor };
      });
      const refund = lines.reduce((a, l) => a + l.refundMinor, 0);
      const method = input.refundMethod || 'cash';
      if (!METHODS.includes(method)) fail('VALIDATION', 'Mode de remboursement invalide');
      const currency = input.refundCurrency || 'HTG';
      const rate = currency === 'USD' ? (st.currentRate()?.rate || fail('NO_RATE', 'Taux de change requis')) : null;
      let session = openSessionFor(ctx, ctx.deviceId);
      if (method === 'cash' && !session) fail('NO_CASH_SESSION', 'Ouvrez une session de caisse pour rembourser en espèces');
      return {
        id: input.id || uuid(), saleId: sale.id, returnNo: st.nextReceiptNo('R'), reason: input.reason || null, approvedBy,
        cashSessionId: session?.id || null, lines, refundHtgMinor: refund,
        refund: { id: uuid(), method, currency, rate, amountMinor: fromHtgMinor(refund, currency, rate) },
      };
    },
    apply(ctx, p) {
      const db = ctx.db;
      for (const l of p.lines) {
        const sl = db.prepare('SELECT qty FROM sale_lines WHERE id=?').get(l.saleLineId);
        const prev = db.prepare('SELECT COALESCE(SUM(qty),0) q FROM return_lines WHERE sale_line_id=?').get(l.saleLineId).q;
        if (!sl || prev + l.qty > sl.qty) {
          if (!ctx.replicated) fail('RETURN_EXCEEDS', 'Quantité retournée supérieure à la quantité vendue');
          ctx.discrepancy('return_exceeds', l.productId, p.id, { saleLineId: l.saleLineId, prev, qty: l.qty });
        }
      }
      db.prepare('INSERT INTO returns (id,sale_id,receipt_no,user_id,approved_by,cash_session_id,reason,refund_htg_minor,created_at) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(p.id, p.saleId, p.returnNo, ctx.user.id, p.approvedBy, p.cashSessionId, p.reason, p.refundHtgMinor, ctx.at);
      for (const l of p.lines) {
        db.prepare('INSERT INTO return_lines (id,return_id,sale_line_id,product_id,qty,resellable,serials_json,refund_minor) VALUES (?,?,?,?,?,?,?,?)')
          .run(l.id, p.id, l.saleLineId, l.productId, l.qty, l.resellable ? 1 : 0, JSON.stringify(l.serials), l.refundMinor);
        const ser = l.serials.length ? l.serials : null;
        ctx.move({ productId: l.productId, type: 'return', qty: l.qty, unitCost: l.unitCostMinor, reason: p.reason || 'Retour client', refType: 'return', refId: p.id, serials: ser });
        if (!l.resellable) {
          // Non revendable : l'unité revient puis sort immédiatement en « endommagé » (traçable, stock vendable inchangé).
          ctx.move({ productId: l.productId, type: 'damaged', qty: -l.qty, unitCost: l.unitCostMinor, reason: 'Retour client non revendable', refType: 'return', refId: p.id, serials: ser });
        }
        for (const s of l.serials) db.prepare('UPDATE serials SET status=?, sale_line_id=NULL, updated_at=? WHERE serial=?').run(l.resellable ? 'in_stock' : 'damaged', ctx.at, s);
      }
      const r = p.refund;
      db.prepare(`INSERT INTO payments (id,return_id,sale_id,cash_session_id,direction,method,currency,amount_minor,rate,amount_htg_minor,status,kind,created_at) VALUES (?,?,?,?,'out',?,?,?,?,?,'confirmed','refund',?)`)
        .run(r.id, p.id, p.saleId, p.cashSessionId, r.method, r.currency, r.amountMinor, r.rate, p.refundHtgMinor, ctx.at);
      ctx.audit('return.create', { returnId: p.id, saleId: p.saleId, refundHtgMinor: p.refundHtgMinor, approvedBy: p.approvedBy });
      return { id: p.id, returnNo: p.returnNo, refundHtgMinor: p.refundHtgMinor, refund: r };
    },
  },
};
