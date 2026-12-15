# Architecture de Stock Lakay

## Choix et justification

| Besoin | Choix |
|---|---|
| Une seule logique métier pour Windows, Android et le serveur | **`packages/core`** en JavaScript (Node.js) : stock, ventes, paiements, retours, caisse, inventaire, droits, synchronisation, sauvegarde |
| Stockage durable hors ligne sur la caisse | **SQLite** (better-sqlite3) en mode WAL et `synchronous=FULL` : chaque vente est écrite sur disque avant d'être confirmée |
| Caisse Windows installable | **Electron** : l'application embarque un nœud Stock Lakay complet (base locale + API sur 127.0.0.1) |
| Application Android légère | **Capacitor** : la même interface web, embarquée dans un APK ; elle parle au service de synchronisation du magasin |
| Interface unique | **React + Vite** (67 ko gzip) : grandes zones tactiles, français par défaut, kreyòl sur les écrans principaux |

Pourquoi pas une application Android « complète » avec sa propre base ? Le cahier des charges autorise une seule caisse à vendre hors ligne par magasin. Le téléphone n'a donc besoin, hors ligne, que de **consulter** un instantané du stock et de **compter**. Une file d'opérations dans le stockage local suffit, et garde l'APK léger pour les téléphones d'entrée de gamme. Les ventes sur mobile passent par le service et sont validées par la même logique métier.

```
 ┌──────────────── Magasin ─────────────────┐
 │                                           │
 │  Caisse Windows (Electron)                │        Téléphones Android (Capacitor)
 │  ├─ interface web                         │        ├─ interface web embarquée
 │  ├─ API locale 127.0.0.1:4100             │        ├─ instantané de stock (cache)
 │  └─ SQLite local (caisse.db)  ──push/pull──► Hub ◄──┤  file de comptages hors ligne
 │      journal d'opérations (UUID)          │   │     └─ ventes en ligne uniquement
 │                                           │   ▼
 │                                     Service de synchronisation (Node + SQLite hub.db)
 └───────────────────────────────────────────┘   peut tourner sur un PC du magasin ou un serveur
```

## Opérations et idempotence

Chaque écriture est une **opération** `{ id (UUID), type, payload, user_id, device_id, created_at }` :

1. **À l'origine** (`Store.execute`), les droits sont contrôlés, puis la charge utile est *préparée* : prix, coût du moment, numéro de reçu, taux de change, répartition des remises. Elle est ensuite *appliquée* dans **une seule transaction SQLite** (vente + lignes + paiements + mouvements de stock + IMEI + journal d'opérations).
2. **Sur les autres nœuds** (`Store.ingest`), la charge utile déjà préparée est rejouée telle quelle. Le résultat est donc identique partout, et le coût historique est conservé.
3. Si l'identifiant existe déjà, l'opération **n'est pas rejouée** et la réponse est « doublon ». Un double clic, une nouvelle tentative après coupure ou un renvoi par la synchronisation ne créent jamais de second encaissement ni de second mouvement.
4. La caisse **pousse** ses opérations dans l'ordre, puis **tire** celles des autres appareils depuis un curseur. Une opération est marquée envoyée seulement après l'accusé du hub, que celui-ci réponde « appliquée » ou « doublon ».

### Conflits
- **Seule la caisse désignée** (`offlineSaleDeviceId`) peut finaliser une vente hors ligne. Les autres appareils reçoivent `OFFLINE_NOT_ALLOWED`.
- Une opération déjà validée ailleurs n'est jamais perdue. Si elle viole une règle à l'arrivée (stock négatif, IMEI déjà vendu ailleurs), elle est appliquée et un **écart** est créé pour le responsable (`discrepancies`).
- **Comptage mobile** : il crée une ligne `count_lines` et **ne modifie jamais le stock**. Le stock théorique au moment du comptage est recalculé à partir des mouvements datés. Une vente hors ligne antérieure au comptage, mais synchronisée après, ne crée donc pas de faux écart. Valider applique `compté − théorique(au comptage)` au stock actuel, sans effacer les ventes faites depuis. Le comptage, la décision, son auteur et le mouvement d'ajustement restent dans l'historique.

## Montants
- Montants en **unités mineures entières** (centimes HTG, cents USD) ; taux et pourcentages en décimal exact (`decimal.js`).
- La HTG est la devise de référence. Chaque paiement conserve **montant, devise, taux appliqué et contre-valeur HTG**.
- La monnaie est rendue uniquement sur les espèces, dans la devise choisie (en USD : arrondi au cent inférieur, en faveur du magasin).
- Le total est réparti exactement sur les lignes (méthode du plus fort reste), ce qui rend les remboursements partiels exacts au centime.

## Schéma de données (migration `001_schema_initial`, `packages/core/src/migrations.js`)

| Table | Rôle |
|---|---|
| `stores` | Magasins (un seul pour le MVP ; `store_id` présent partout) |
| `users`, `auth_sessions` | Comptes (PIN haché scrypt), rôles `owner` / `manager` / `cashier` |
| `settings` | Paramètres : taxes, limites de remise, caisse hors ligne, reçu… |
| `categories` (`options_json` configurable), `suppliers` | Référentiels |
| `products` | Fiche : nom, catégorie, SKU, code-barres, fournisseur, coût, prix, unité, stock minimum, emplacement, `serialized`, variantes (`group_name` + `attributes_json` modèle/couleur/capacité) |
| `stock_levels` | Stock par magasin et produit |
| `stock_movements` | **Tout** mouvement : `initial`, `receipt`, `sale`, `return`, `damaged`, `loss`, `exit`, `supplier_return`, `correction`, `inventory`, avec date, motif, utilisateur, appareil, coût unitaire et IMEI |
| `serials` | IMEI / numéros de série : `in_stock`, `sold`, `damaged`, `lost` |
| `exchange_rates` | Taux saisis par le responsable (historique) |
| `cash_sessions` | Ouverture (fonds par devise), clôture : attendu / compté / écart par devise, paiements électroniques |
| `sales`, `sale_lines`, `payments` | Ventes, lignes (coût au moment de la vente), paiements (entrées, monnaie rendue, remboursements) |
| `returns`, `return_lines` | Retours rattachés au reçu d'origine (revendable ou non) |
| `count_sessions`, `count_lines` | Inventaires physiques et leur résolution |
| `discrepancies` | Écarts à résoudre : caisse, stock négatif, IMEI en conflit, opération refusée |
| `audit_log` | Journal des actions sensibles |
| `ops`, `sync_state` | Journal d'opérations et curseurs de synchronisation |

## Droits
Les droits sont contrôlés **dans la logique métier** (`permissions.js`, appelée par chaque opération), y compris sur la caisse hors ligne. Les coûts et marges ne sont renvoyés qu'au propriétaire.

| | Propriétaire | Responsable | Caissier |
|---|---|---|---|
| Ventes, session de caisse | ✓ | ✓ | ✓ (sa session) |
| Remise | illimitée | ≤ 20 % (paramétrable), autorise celles des caissiers | ≤ 5 % sans autorisation |
| Retours | ✓ | ✓ | avec PIN d'un responsable |
| Réception, ajustements, import, validation d'inventaire, taux de change | ✓ | ✓ | — |
| Comptage | ✓ | ✓ | ✓ |
| Coûts, marges, paramètres, utilisateurs, sauvegarde et restauration | ✓ | — | — |

## Évolution vers plusieurs magasins
- `store_id` figure déjà dans `stock_levels`, `stock_movements`, `cash_sessions` et `sales`. Il faudra ajouter un `storeId` par nœud et filtrer les synchronisations par magasin.
- Transferts entre dépôts : deux mouvements liés, `transfer_out` (dépôt A) et `transfer_in` (dépôt B), portés par une même opération `stock.transfer`, avec un statut « en transit » si nécessaire.
- Une caisse hors ligne autorisée par magasin (`offlineSaleDeviceId` par magasin).
- Le hub peut devenir un service en ligne (PostgreSQL possible), avec le même protocole push/pull.
