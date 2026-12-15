// Français par défaut, kreyòl ayisyen pour les écrans principaux.
// NB : traduction kreyòl à faire relire par un locuteur natif avant le pilote.
import { createContext, useContext } from 'react';

const D = {
  fr: {
    appName: 'Stock Lakay', login: 'Connexion', username: "Nom d'utilisateur", pin: 'Code PIN', signIn: 'Se connecter', logout: 'Déconnexion',
    pos: 'Caisse', sales: 'Ventes', stock: 'Stock', inventory: 'Inventaire', discrepancies: 'Écarts', cash: 'Session de caisse', dashboard: 'Tableau de bord',
    settings: 'Paramètres', audit: 'Journal', device: 'Réglages appareil', reorder: 'À recommander',
    online: 'Connecté', offline: 'Hors ligne', pendingOps: 'opération(s) en attente', lastSync: 'Dernière synchro', syncNow: 'Synchroniser',
    search: 'Rechercher ou scanner (nom, SKU, code-barres, IMEI)', add: 'Ajouter', cart: 'Panier', emptyCart: 'Panier vide', qty: 'Qté', price: 'Prix',
    total: 'Total', subtotal: 'Sous-total', discount: 'Remise', cartDiscount: 'Remise panier', tax: 'Taxe', pay: 'Encaisser', payments: 'Paiements',
    method: 'Mode', currency: 'Devise', amount: 'Montant', addPayment: 'Ajouter un paiement', remaining: 'Reste à payer', change: 'Monnaie à rendre',
    changeIn: 'Rendre la monnaie en', confirmed: 'Confirmé sur le canal de paiement', validate: 'Valider la vente', cancel: 'Annuler', close: 'Fermer',
    print: 'Imprimer', pdf: 'PDF', receipt: 'Reçu', newSale: 'Nouvelle vente', inStock: 'en stock', outOfStock: 'Rupture', imei: 'IMEI / N° de série',
    chooseImei: 'Choisir les IMEI', openCash: 'Ouvrir la caisse', openingFloat: 'Fonds de départ', closeCash: 'Clôturer la caisse', expected: 'Attendu',
    counted: 'Compté', difference: 'Écart', electronic: 'Paiements électroniques', rate: 'Taux du jour', product: 'Produit', products: 'Articles',
    movements: 'Mouvements', receive: 'Réception', adjust: 'Ajustement', import: 'Import CSV', export: 'Export CSV', save: 'Enregistrer', reason: 'Motif',
    lowStock: 'Stock bas', count: 'Compter', countedQty: 'Quantité comptée', stockAsOf: 'Stock mis à jour le', queued: 'Enregistré hors ligne, sera envoyé',
    accept: 'Accepter le comptage', reject: 'Garder le stock', custom: 'Quantité personnalisée', returnItems: 'Retour', resellable: 'Revendable',
    approval: 'Autorisation du responsable', approverUser: 'Responsable', confirmPayment: 'Confirmer le paiement', pendingSale: 'En attente',
    netSales: 'Ventes nettes', transactions: 'Transactions', topProducts: 'Meilleures ventes', grossMargin: 'Marge brute estimée', language: 'Langue',
    offlineSalesBlocked: 'Hors ligne : seule la caisse principale peut encaisser. Les comptages restent possibles.', noSession: 'Aucune session de caisse ouverte.',
  },
  ht: {
    appName: 'Stock Lakay', login: 'Konekte', username: 'Non itilizatè', pin: 'Kòd PIN', signIn: 'Antre', logout: 'Dekonekte',
    pos: 'Kès', sales: 'Vant', stock: 'Stòk', inventory: 'Envantè', discrepancies: 'Diferans', cash: 'Sesyon kès', dashboard: 'Tablo',
    settings: 'Paramèt', audit: 'Jounal', device: 'Paramèt aparèy', reorder: 'Pou kòmande',
    online: 'Konekte', offline: 'San entènèt', pendingOps: 'operasyon ap tann', lastSync: 'Dènye senkwonizasyon', syncNow: 'Senkwonize',
    search: 'Chèche oswa eskane (non, SKU, kòd ba, IMEI)', add: 'Ajoute', cart: 'Panyen', emptyCart: 'Panyen an vid', qty: 'Kantite', price: 'Pri',
    total: 'Total', subtotal: 'Sou-total', discount: 'Rabè', cartDiscount: 'Rabè sou panyen', tax: 'Taks', pay: 'Touche', payments: 'Peman',
    method: 'Mwayen', currency: 'Lajan', amount: 'Kantite lajan', addPayment: 'Ajoute yon peman', remaining: 'Sa ki rete pou peye', change: 'Monnen pou remèt',
    changeIn: 'Remèt monnen an an', confirmed: 'Peman an konfime', validate: 'Valide vant lan', cancel: 'Anile', close: 'Fèmen',
    print: 'Enprime', pdf: 'PDF', receipt: 'Resi', newSale: 'Nouvo vant', inStock: 'nan stòk', outOfStock: 'Pa genyen', imei: 'IMEI / Nimewo seri',
    chooseImei: 'Chwazi IMEI yo', openCash: 'Louvri kès la', openingFloat: 'Lajan pou kòmanse', closeCash: 'Fèmen kès la', expected: 'Sa ki ta dwe genyen',
    counted: 'Sa ki konte', difference: 'Diferans', electronic: 'Peman elektwonik', rate: 'To jodi a', product: 'Pwodui', products: 'Atik',
    movements: 'Mouvman', receive: 'Resepsyon', adjust: 'Ajisteman', import: 'Enpòte CSV', export: 'Ekspòte CSV', save: 'Anrejistre', reason: 'Rezon',
    lowStock: 'Stòk ba', count: 'Konte', countedQty: 'Kantite ki konte', stockAsOf: 'Stòk la mete ajou', queued: 'Anrejistre san entènèt, l ap voye pita',
    accept: 'Aksepte konte a', reject: 'Kenbe stòk la', custom: 'Lòt kantite', returnItems: 'Retou', resellable: 'Ka revann',
    approval: 'Otorizasyon responsab la', approverUser: 'Responsab', confirmPayment: 'Konfime peman an', pendingSale: 'Ap tann',
    netSales: 'Vant nèt', transactions: 'Tranzaksyon', topProducts: 'Sa ki vann plis', grossMargin: 'Maj brit estime', language: 'Lang',
    offlineSalesBlocked: 'San entènèt : se sèlman kès prensipal la ki ka touche. Ou ka toujou konte stòk.', noSession: 'Pa gen sesyon kès ki louvri.',
  },
};

export const I18n = createContext({ lang: 'fr', t: (k) => k });
export const makeT = (lang) => (k) => D[lang]?.[k] ?? D.fr[k] ?? k;
export const useT = () => useContext(I18n);

export const METHOD_LABEL = { cash: 'Espèces / Kach', card: 'Carte / Kat', moncash: 'MonCash', natcash: 'NatCash', other: 'Autre / Lòt' };
export const MOVE_LABEL = {
  receipt: 'Réception', initial: 'Stock initial', sale: 'Vente', return: 'Retour client', damaged: 'Endommagé', loss: 'Perte', exit: 'Sortie',
  supplier_return: 'Retour fournisseur', correction: 'Correction', inventory: 'Validation inventaire',
};
export const ROLE_LABEL = { owner: 'Propriétaire', manager: 'Responsable', cashier: 'Caissier' };
