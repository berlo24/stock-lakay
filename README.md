# Stock Lakay

Gestion de stock et caisse (POS) pour les petites et moyennes entreprises en Haïti, conçue pour fonctionner **hors ligne**. Premier pilote : un magasin de téléphones et d'accessoires. Les catégories et le suivi IMEI sont configurables pour d'autres commerces.

> MVP avec données **100 % fictives**.

## Ce que fait le MVP
- **Caisse Windows** (Electron) : recherche et scan, panier, remises autorisées, paiements HTG/USD (taux saisi par le responsable), espèces, carte, MonCash, NatCash, paiements répartis, monnaie rendue avec sa devise, reçu 80 mm et PDF. Tout fonctionne **sans Internet**.
- **Android** (Capacitor) : consultation du stock avec la date de dernière mise à jour, scan, **inventaire hors ligne**, encaissement quand l'appareil est connecté.
- **Stock** : fiches avec variantes (modèle, couleur, capacité), IMEI obligatoire pour les produits sérialisés, entrées, sorties, retours, pertes, articles endommagés et corrections (date, motif et utilisateur conservés), alertes de stock bas, liste de réapprovisionnement, import CSV avec aperçu et rapport des rejets, export CSV. Vente impossible sous zéro.
- **Synchronisation** : identifiant unique par opération, aucun double encaissement, état de synchronisation et nombre d'opérations en attente, écarts présentés au responsable avec leur historique.
- **Caisse** : ouverture avec fonds par devise, clôture attendu / compté / écart par devise, paiements électroniques séparés.
- **Rôles** propriétaire, responsable et caissier, contrôlés dans la logique métier. Journal des actions sensibles. Sauvegarde chiffrée et restauration vérifiée.
- **Tableau de bord** : ventes nettes, transactions, meilleures ventes, stock faible, marge brute estimée au coût historique. Taxe configurable et affichée sur les reçus.
- Interface en **français**, avec le **kreyòl** pour les écrans principaux. Grandes zones tactiles.

## Démarrage rapide
```bash
npm install
npm test        # 18 tests, dont les 8 scénarios exigés
npm run demo    # ouvrez http://127.0.0.1:4100
```
Comptes : `proprietaire`/1111, `responsable`/2222, `caissier`/3333, `caissier2`/4444.

## Documentation
- [Architecture, schéma de données, synchronisation, évolution multi-magasins](docs/ARCHITECTURE.md)
- [Installation Windows, Android et service de synchronisation](docs/INSTALLATION.md)
- [Rapport des scénarios vérifiés](docs/RAPPORT-TESTS.md)
- [Signer l'installateur Windows](docs/SIGNATURE-WINDOWS.md)

## Structure
```
packages/core   logique métier partagée (SQLite, opérations, synchronisation, sauvegarde, reçus)
apps/server     API HTTP : mode « hub » (service de synchronisation) ou « register » (caisse locale)
apps/web        interface React commune (caisse, mobile)
apps/desktop    application Windows (Electron)
apps/mobile     application Android (Capacitor)
```
