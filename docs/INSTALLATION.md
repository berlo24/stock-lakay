# Installation

Prérequis communs : **Node.js 22.12 ou plus récent** (LTS) et Git.

```bash
git clone https://github.com/berlo24/stock-lakay.git
cd stock-lakay
npm install
npm test            # 18 tests, dont les 8 scénarios du cahier des charges
npm run demo        # hub :4000 + caisse :4100 avec données fictives
```

Ouvrez http://127.0.0.1:4100 (caisse). Comptes de démonstration :

| Rôle | Identifiant | PIN |
|---|---|---|
| Propriétaire | `proprietaire` | 1111 |
| Responsable | `responsable` | 2222 |
| Caissier | `caissier` | 3333 |
| Caissier mobile | `caissier2` | 4444 |

## 1. Service de synchronisation (hub)
Il tourne sur un PC toujours allumé du magasin (ou sur un serveur). Les téléphones et la caisse s'y connectent par le réseau local.

```bash
SL_SYNC_KEY="une-clé-longue-et-secrète" SL_SEED=false node apps/server/src/main.js --mode hub --port 4000
```
- Données : `data/hub/hub.db`. Variable `SL_DATA_DIR` pour un autre dossier.
- `SL_SEED=false` : pas de données de démonstration.
- Ouvrez le port 4000 dans le pare-feu Windows pour le réseau privé.
- L'interface est aussi servie par le hub (`npm run build:web` au préalable). Un navigateur Android peut donc l'utiliser à l'adresse `http://IP-du-PC:4000`, avec la limite d'un navigateur (pas d'accès hors ligne sans l'APK).

## 2. Caisse principale Windows (Electron)
Sur un PC Windows 10/11 64 bits, avec Node.js 22.12+, Git et les **outils de compilation Visual Studio** (« Desktop development with C++ ») pour le module SQLite :

```bash
npm install
npm run desktop:win      # produit apps/desktop/out/Stock Lakay Setup 0.1.0.exe
```

> **Smart App Control** bloque l'installateur s'il n'est pas signé. Pour une application acceptée par Windows (paquet Microsoft Store gratuit, ou `.exe` signé avec un certificat), suivez [SIGNATURE-WINDOWS.md](SIGNATURE-WINDOWS.md).
Installez le `.exe`. Au premier lancement, le fichier `config.json` est créé dans `%APPDATA%\Stock Lakay\` (menu **Fichier › Ouvrir la configuration**) :

```json
{ "hubUrl": "http://192.168.1.10:4000", "syncKey": "une-clé-longue-et-secrète",
  "deviceId": "caisse-principale", "deviceCode": "C1", "port": 4100, "seed": false }
```
- `deviceId` doit correspondre au paramètre **Caisse autorisée à vendre hors ligne** (par défaut `caisse-principale`). Une caisse secondaire prend un autre identifiant (ex. `caisse-2`, code `C2`) : elle ne pourra encaisser que connectée.
- Base locale : `%APPDATA%\Stock Lakay\donnees\caisse.db`. Sauvegardes : `Documents\Stock Lakay\Sauvegardes\`.
- Imprimante thermique 80 mm : installez son pilote Windows, puis choisissez-la dans la fenêtre d'impression du reçu (format 80 mm). Le bouton PDF produit un reçu de 80 mm de large.
- Lecteur de codes-barres USB : aucun réglage, il agit comme un clavier dans le champ de recherche.

Pour tester sans installateur : `npm run desktop`.

## 3. Application Android (Capacitor)
Sur un poste avec **Android Studio** (SDK Android et JDK 21) et **Node.js 24+** (exigé par Capacitor 9) :

```bash
cd apps/mobile
npm run android:init     # une seule fois : crée le projet android/ et autorise HTTP local + caméra
npm run android:apk      # APK de débogage : android/app/build/outputs/apk/debug/app-debug.apk
# ou : npm run android:open puis Build › Generate Signed Bundle / APK pour une version signée
```
Installez l'APK sur le téléphone. Au premier lancement, renseignez **Réglages appareil** : l'adresse du hub (`http://192.168.1.10:4000`) et un identifiant unique (`mobile-01`).

Sur le téléphone :
- Consultation du stock avec la date de dernière mise à jour, utilisable hors ligne.
- Scan par la caméra (si le téléphone prend en charge l'API BarcodeDetector) ou par un lecteur Bluetooth.
- Inventaire hors ligne : les comptages sont gardés dans le téléphone et envoyés avec leur identifiant unique au retour du réseau.
- Encaissement **uniquement connecté**, si le rôle le permet (ouverture d'une session de caisse propre au téléphone).

## 4. Sauvegarde et restauration
Propriétaire › **Paramètres › Sauvegarde locale chiffrée**.
1. Saisissez une phrase de passe (8 caractères minimum, à conserver hors de l'ordinateur) et cliquez sur **Créer une sauvegarde**. Le fichier `.slbk` est chiffré en AES-256-GCM.
2. Copiez régulièrement les fichiers `.slbk` sur une clé USB.
3. Restauration : choisissez le fichier et saisissez la phrase de passe. L'application déchiffre le fichier, vérifie l'empreinte SHA-256, lance `PRAGMA integrity_check` et compare les compteurs (ventes, total des ventes, mouvements, stock). Elle ne remplace la base qu'après ces contrôles, et garde une copie de sécurité de la base remplacée (`caisse.db.before-restore-…`).
4. Après la restauration, la caisse renvoie au hub les opérations encore marquées en attente. Le hub ignore celles qu'il a déjà reçues.
