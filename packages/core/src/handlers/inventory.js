import { fail } from '../errors.js';
import { uuid } from '../ids.js';

/** Stock théorique à une date donnée, recalculé à partir des mouvements. */
export function qtyAt(ctx, productId, at) {
  return ctx.db.prepare('SELECT COALESCE(SUM(qty),0) q FROM stock_movements WHERE store_id=? AND product_id=? AND created_at <= ?').get(ctx.storeId, productId, at).q;
}

export const inventoryHandlers = {
  'count.session.create': {
    prepare(ctx, input) {
      ctx.assert('count.record');
      return { id: input.id || uuid(), name: input.name || `Inventaire ${ctx.at.slice(0, 10)}` };
    },
    apply(ctx, p) {
      ctx.db.prepare("INSERT OR IGNORE INTO count_sessions (id,name,status,created_by,created_at) VALUES (?,?,'open',?,?)").run(p.id, p.name, ctx.user.id, ctx.at);
      return { id: p.id };
    },
  },

  /**
   * Comptage physique (souvent saisi hors ligne sur mobile). Ne modifie JAMAIS le stock :
   * il crée une ligne d'écart que le responsable doit valider.
   */
  'count.record': {
    prepare(ctx, input) {
      ctx.assert('count.record');
      const p = ctx.db.prepare('SELECT id FROM products WHERE id=?').get(input.productId);
      if (!p) fail('NOT_FOUND', 'Produit introuvable');
      const counted = Number(input.countedQty);
      if (!Number.isInteger(counted) || counted < 0) fail('VALIDATION', 'Quantité comptée invalide');
      const countedAt = input.countedAt && input.countedAt <= ctx.at ? input.countedAt : ctx.at;
      return {
        id: input.id || uuid(), countSessionId: input.countSessionId || null, productId: p.id, countedQty: counted,
        snapshotQty: input.snapshotQty ?? null, snapshotAt: input.snapshotAt ?? null, countedAt, note: input.note || null,
      };
    },
    apply(ctx, p) {
      const system = qtyAt(ctx, p.productId, p.countedAt);
      const status = system === p.countedQty ? 'matched' : 'pending';
      ctx.db.prepare(`INSERT INTO count_lines (id,count_session_id,product_id,counted_qty,snapshot_qty,snapshot_at,system_qty_at_count,counted_at,counted_by,device_id,status,note)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(p.id, p.countSessionId, p.productId, p.countedQty, p.snapshotQty, p.snapshotAt, system, p.countedAt, ctx.user.id, ctx.deviceId, status, p.note);
      ctx.audit('count.record', { id: p.id, productId: p.productId, countedQty: p.countedQty, systemQtyAtCount: system });
      return { id: p.id, status, systemQtyAtCount: system, difference: p.countedQty - system };
    },
  },

  /**
   * Résolution par le responsable.
   *  accept : applique l'écart constaté au moment du comptage (compté - théorique à cette date)
   *           au stock actuel, ce qui préserve les ventes intervenues depuis.
   *  reject : conserve le stock actuel.
   *  custom : fixe une quantité finale saisie.
   */
  'count.resolve': {
    prepare(ctx, input) {
      ctx.assert('count.resolve');
      const l = ctx.db.prepare('SELECT * FROM count_lines WHERE id=?').get(input.lineId);
      if (!l) fail('NOT_FOUND', 'Ligne de comptage introuvable');
      if (l.status === 'resolved') fail('VALIDATION', 'Écart déjà résolu');
      const current = ctx.qty(l.product_id);
      // recalcul au moment de la décision : intègre les ventes hors ligne synchronisées après le comptage
      const systemAtCount = qtyAt(ctx, l.product_id, l.counted_at);
      let finalQty;
      if (input.decision === 'accept') finalQty = current + (l.counted_qty - systemAtCount);
      else if (input.decision === 'reject') finalQty = current;
      else if (input.decision === 'custom') finalQty = Number(input.finalQty);
      else fail('VALIDATION', 'Décision invalide (accept, reject ou custom)');
      if (!Number.isInteger(finalQty) || finalQty < 0) fail('VALIDATION', 'La quantité finale ne peut pas être négative');
      if (!input.note && input.decision !== 'accept') fail('VALIDATION', 'Un commentaire est requis pour cette décision');
      return { lineId: l.id, productId: l.product_id, decision: input.decision, currentQty: current, systemQtyAtCount: systemAtCount, countedQty: l.counted_qty, finalQty, adjustment: finalQty - current, note: input.note || null };
    },
    apply(ctx, p) {
      let movementId = null;
      if (p.adjustment !== 0) {
        movementId = ctx.move({ productId: p.productId, type: 'inventory', qty: p.adjustment, reason: `Validation inventaire (${p.decision})${p.note ? ' : ' + p.note : ''}`, refType: 'count', refId: p.lineId });
      }
      ctx.db.prepare("UPDATE count_lines SET status='resolved', resolution=?, final_qty=?, adjustment_qty=?, movement_id=?, resolved_by=?, resolved_at=?, note=COALESCE(?,note) WHERE id=?")
        .run(p.decision, p.finalQty, p.adjustment, movementId, ctx.user.id, ctx.at, p.note, p.lineId);
      ctx.audit('count.resolve', p);
      return { lineId: p.lineId, finalQty: p.finalQty, adjustment: p.adjustment };
    },
  },

  'discrepancy.resolve': {
    prepare(ctx, input) {
      ctx.assert('discrepancy.resolve');
      const d = ctx.db.prepare('SELECT * FROM discrepancies WHERE id=?').get(input.id);
      if (!d) fail('NOT_FOUND', 'Écart introuvable');
      if (d.status === 'resolved') fail('VALIDATION', 'Écart déjà résolu');
      if (!input.resolution || String(input.resolution).trim().length < 3) fail('VALIDATION', 'Décrivez la résolution');
      return { id: d.id, resolution: String(input.resolution).trim() };
    },
    apply(ctx, p) {
      ctx.db.prepare("UPDATE discrepancies SET status='resolved', resolved_by=?, resolved_at=?, resolution=? WHERE id=? AND status='open'").run(ctx.user.id, ctx.at, p.resolution, p.id);
      ctx.audit('discrepancy.resolve', p);
      return { id: p.id };
    },
  },
};
