# Rapport des scénarios vérifiés

Date : 15 décembre 2026. Environnement : Linux, Node.js 22.23, SQLite 3.49 (better-sqlite3 13.2), Chrome sans interface graphique.
Commande : `npm test`. Résultat : **18 tests, 18 réussis, 0 échec** (environ 10 s).

Toutes les données sont fictives (marque « Lakay », IMEI de démonstration 3599…).

## Les 8 scénarios exigés

| # | Scénario | Test (fichier) | Ce qui est réellement vérifié | Résultat |
|---|---|---|---|---|
| 1 | Réception de 10 téléphones, vente de 2, stock final de 8 | `packages/core/test/scenarios.test.js` › 1 | Réception de 10 unités avec 10 IMEI, vente de 2 IMEI. Stock = 8, mouvements `receipt +10` puis `sale -2`, 8 IMEI en stock et 2 vendus | ✅ |
| 2 | Vente hors ligne, redémarrage, puis synchronisation sans doublon | scenarios › 2 (et 2b) | Base sur fichier, hub coupé. La vente est enregistrée et la monnaie calculée. La synchronisation échoue. **Fermeture et réouverture de la base** : vente, stock et file d'attente intacts. Après retour du réseau : 1 vente au hub, stock du hub −3, un seul mouvement. Une 2ᵉ synchronisation n'envoie rien. 2b : une caisse secondaire hors ligne est refusée (`OFFLINE_NOT_ALLOWED`) | ✅ |
| 3 | Vente déjà enregistrée envoyée deux fois au serveur : un seul mouvement | scenarios › 3 | Le hub applique la vente mais la réponse est perdue. La caisse renvoie, le hub répond « doublon ». Un 3ᵉ envoi brut de la même opération est aussi un doublon : 1 mouvement, 1 paiement, stock −1 | ✅ |
| 4 | Tentative de vendre un IMEI déjà vendu : vente bloquée | scenarios › 4 | Refus `SERIAL_UNAVAILABLE` (« déjà vendu »). Aucune vente créée, stock inchangé. Une vente sans IMEI pour un produit sérialisé est aussi refusée. Conflit entre appareils (même IMEI vendu en ligne sur mobile et hors ligne en caisse) : écarts `serial_conflict` et `negative_stock` présentés au responsable | ✅ |
| 5 | Retour d'une unité revendable : remboursement et stock | scenarios › 5 | 2 câbles vendus (800 HTG), retour de 1 avec PIN du responsable : remboursement 400 HTG, stock +1, espèces attendues −400. Un retour non revendable est remboursé sans remise en stock. Un retour au-delà de la quantité vendue est refusé (`RETURN_EXCEEDS`). Un téléphone retourné revendable retrouve son IMEI en stock | ✅ |
| 6 | Paiement mixte HTG/USD et clôture avec écart par devise | scenarios › 6 | Taux 132,50. 39 500 HTG payés avec 200 USD (26 500 HTG) + 15 000 HTG, monnaie 2 000 HTG. Montant, devise et taux sont conservés sur le paiement. Carte affichée à part. Monnaie rendue en USD : 12,83 USD. Clôture : attendu HTG 18 000 / USD 227,17, compté HTG 17 900 → **écart −100 HTG, 0 USD**, journalisé | ✅ |
| 7 | Comptage mobile hors ligne pendant une vente | scenarios › 7 et 7b | Comptage de 19 au temps T1 (instantané 20). Vente de 2 en caisse à T2. Le comptage arrive à T3, envoyé deux fois : 1 seule ligne. **Stock non écrasé** (18). Le responsable voit théorique 20, compté 19, écart −1, la vente intervenue depuis et un stock final proposé de 17. Un caissier ne peut pas valider. Après validation : stock 17, historique `receipt → sale → inventory`, la ligne de comptage est conservée, la caisse reçoit le résultat. 7b : une vente hors ligne faite avant le comptage mais synchronisée après ne crée pas de faux écart | ✅ |
| 8 | Restauration de la sauvegarde et contrôle | scenarios › 8 | Sauvegarde chiffrée par le propriétaire (refusée au caissier, contenu illisible en clair). Activité après la sauvegarde. Mauvaise phrase de passe refusée, fichier altéré refusé. Restauration : intégrité `ok`, empreinte (ventes, total, mouvements, stock) identique, stock et ventes d'avant sauvegarde retrouvés, l'application continue de vendre | ✅ |

## Règles complémentaires testées
`packages/core/test/rules.test.js` et `apps/server/test/http.test.js` :
- Calcul décimal exact (0,1 + 0,2, conversions USD, taxe incluse ou ajoutée).
- Vente bloquée si le stock deviendrait négatif, y compris le même produit sur deux lignes. Transaction entièrement annulée.
- Remise : 5 % permis au caissier. Au-delà, PIN d'un responsable requis. Mauvais PIN refusé. Approbation journalisée.
- MonCash non confirmé : vente « en attente », aucune sortie de stock avant confirmation. Annulation possible.
- Droits : caissier sans réception ni ajustement, responsable sans gestion des utilisateurs ni paramètres, coûts et marges masqués hors propriétaire, le responsable ne peut pas modifier un coût.
- Import CSV : aperçu, 5 types de rejets avec motifs, stock initial enregistré comme mouvement `initial`, IMEI importés, export CSV des articles et des mouvements.
- Reçu 80 mm (≤ 42 colonnes) avec paramètres de taxe et IMEI. Tableau de bord : la marge utilise le coût **au moment de la vente**, même après un changement de coût.
- **Parcours HTTP complet** avec un vrai hub et une vraie caisse sur deux ports : connexion par PIN, réception, refus 403 pour le caissier, coupure du hub, vente hors ligne, double envoi avec le même `Idempotency-Key`, reçu PDF (`%PDF`) et texte, retour du réseau, stock du hub correct, comptage mobile envoyé deux fois, écart visible par le responsable (403 pour le caissier), clôture sans écart, export et import CSV.

## Vérifications de l'interface (Chrome sans interface graphique, captures d'écran)
Faites avec Puppeteer, sur un hub et une caisse lancés en local :
- Connexion par PIN, passage du français au kreyòl.
- Caisse : ouverture avec fonds HTG/USD, recherche, panier, paiement 500 HTG + 10 USD, monnaie 325,00 HTG affichée, reçu 80 mm à l'écran.
- Stock : réception de 10 téléphones avec IMEI (stock 2 → 12), vente de 2 par scan d'IMEI (→ 10), retour revendable (reçu de retour, 39 500 HTG remboursés).
- Mobile (360 px, navigateur Android simulé) : comptage envoyé, écart affiché chez le responsable avec choix accepter, garder ou personnaliser.
- Clôture en kreyòl : écart HTG affiché en rouge et journalisé.
- Paramètres : sauvegarde créée, puis restauration « vérifiée (intégrité : ok) ».
- Aucune erreur JavaScript relevée pendant ces parcours.

## Ce qui n'a PAS été vérifié ici
- **Installateur Windows (.exe)** : la compilation Electron a échoué dans cet environnement, car le téléchargement des en-têtes Electron (electronjs.org) y est bloqué. Le code Electron est écrit mais n'a pas été lancé. À compiler et tester sur un PC Windows (`npm run desktop:win`).
- **APK Android** : le projet Android est généré (Capacitor 9), mais le SDK Android est absent ici. À compiler avec Android Studio. Non testé sur un vrai téléphone d'entrée de gamme.
- Impression sur une vraie imprimante thermique, et lecteur de codes-barres physique.
- Scan par la caméra (API BarcodeDetector) : non testé sur un appareil.
- Traductions en kreyòl : à faire relire par un locuteur natif.
- Performances sur connexion lente réelle et charge de plusieurs caisses simultanées.
