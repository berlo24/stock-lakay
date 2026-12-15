import { fail } from './errors.js';

export const ROLES = ['owner', 'manager', 'cashier'];
export const ROLE_LABELS = { owner: 'Propriétaire', manager: 'Responsable', cashier: 'Caissier' };

const P = {
  owner: ['*'],
  manager: [
    'product.read', 'product.write', 'stock.read', 'stock.receive', 'stock.adjust', 'stock.import', 'stock.export',
    'count.record', 'count.resolve', 'sale.create', 'sale.discount', 'sale.discount.approve', 'sale.return',
    'cash.open', 'cash.close', 'cash.any_session', 'rate.set', 'discrepancy.resolve', 'report.basic', 'audit.read',
  ],
  cashier: ['product.read', 'stock.read', 'count.record', 'sale.create', 'sale.discount', 'cash.open', 'cash.close'],
};

/** Permissions réservées : coûts, marges, paramètres, utilisateurs, sauvegardes. */
export const OWNER_ONLY = ['settings.write', 'user.write', 'cost.read', 'report.margin', 'backup.create', 'backup.restore'];

export function can(user, perm) {
  if (!user || !user.active) return false;
  const list = P[user.role] || [];
  return list.includes('*') || list.includes(perm);
}

export function assertCan(user, perm) {
  if (!user) fail('UNAUTHENTICATED', 'Connexion requise');
  if (!can(user, perm)) fail('FORBIDDEN', `Action non autorisée pour le rôle ${ROLE_LABELS[user.role] || user.role} (${perm})`);
}
