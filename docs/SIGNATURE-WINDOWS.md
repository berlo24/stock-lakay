# Signer l'application Windows (Smart App Control)

Sur un PC où **Smart App Control** est actif, Windows bloque une application qui n'est pas signée par un éditeur de confiance. C'est le cas de l'installateur `.exe` actuel de Stock Lakay. Ce guide explique comment obtenir une application signée **sans toucher aux réglages de sécurité de Windows**.

> Ce document ne contient aucun secret. Les mots de passe, codes et identifiants se donnent uniquement par variables d'environnement, au moment de la construction, et ne doivent jamais être ajoutés au dépôt.

## Les options en décembre 2026

| Option | Coût | Accessible à un particulier en Haïti ? | Passe Smart App Control ? |
|---|---|---|---|
| **A. Microsoft Store (paquet MSIX)** | **Gratuit** | Oui : inscription individuelle gratuite dans près de 200 pays (pièce d'identité + selfie) | Oui : le Store signe le paquet entier avec la signature de Microsoft |
| B. Certificat de signature « individuel » (IV/OV) | Certum (cloud SimplySign) : à partir d'environ 209 €/an. SSL.com : 129 $/an + 180 $/an pour la signature cloud eSigner | À vérifier à l'achat (validation d'identité par pièce officielle) | En principe oui, mais Microsoft vérifie aussi la réputation : une application nouvelle peut rester bloquée quelque temps |
| C. Azure Artifact Signing (ex-Trusted Signing) | ~10 $/mois | **Non** : réservé aux particuliers des États-Unis et du Canada (et aux organisations des États-Unis, du Canada, de l'UE et du Royaume-Uni) | Oui, avec la même réserve de réputation |
| Certificat EV | 400 $/an ou plus | Oui | Depuis 2024, un EV n'apporte plus de confiance immédiate : même comportement qu'un OV |

**Recommandation : l'option A (Microsoft Store).** Elle est gratuite, accessible depuis Haïti, et c'est la seule qui couvre d'office tous les fichiers du paquet. L'option B reste la solution de secours si le Store refuse l'application ou si vous voulez distribuer un `.exe` hors du Store. L'option C n'est pas possible aujourd'hui pour vous ; la configuration est quand même prête si cela change.

Sources : [Microsoft, options de signature](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options), [Microsoft, signature et Smart App Control](https://learn.microsoft.com/en-us/windows/apps/develop/smart-app-control/code-signing-for-smart-app-control), [inscription gratuite au Store](https://blogs.windows.com/windowsdeveloper/2025/09/10/free-developer-registration-for-individual-developers-on-microsoft-store/), [Certum](https://shop.certum.eu/standard-code-signing-in-the-cloud.html), [SSL.com IV](https://ssl.com/products/software-integrity/code-signing/iv/), [SSL.com eSigner](https://ssl.com/guide/esigner-pricing-for-code-signing/).

---

## Option A : publier sur le Microsoft Store (recommandé)

### Ce que vous faites une seule fois

1. **Créer le compte développeur (gratuit).** Allez sur <https://storedeveloper.microsoft.com>, choisissez **Individual developer**, connectez-vous avec un compte Microsoft personnel, puis vérifiez votre identité (pièce officielle + selfie). Vérifiez à cette étape que **Haïti** figure dans la liste des pays.
2. **Réserver le nom.** Dans Partner Center › **Apps and games** › **New product** › **MSIX or PWA app**, réservez « Stock Lakay » (ou une variante si le nom est pris).
3. **Relever l'identité du paquet.** Dans la fiche du produit › **Product identity**, copiez trois valeurs :
   - `Package/Identity/Name` (exemple : `12345Berlin.StockLakay`)
   - `Package/Identity/Publisher` (exemple : `CN=1A2B3C4D-....`)
   - `Package/Properties/PublisherDisplayName` (le nom d'éditeur affiché)

   Ces valeurs ne sont pas secrètes, mais elles vous sont propres : on les passe par variables d'environnement.

### Construire le paquet Store (sur votre PC Windows)

Dans PowerShell, à la racine du projet (`C:\Users\berda\projets\stock-lakay`) :

```powershell
git pull
npm install
$env:STORE_IDENTITY_NAME = "12345Berlin.StockLakay"          # valeur copiée depuis Partner Center
$env:STORE_PUBLISHER = "CN=1A2B3C4D-...."                    # idem
$env:STORE_PUBLISHER_DISPLAY_NAME = "Votre nom d'éditeur"    # idem
npm run desktop:store
```

Le paquet est produit dans `apps\desktop\out\` (fichier `Stock Lakay 0.1.0.appx`). Il n'est pas signé : c'est normal, **le Store le signe lui-même** après la certification. Ne l'installez pas directement sur votre PC (Windows le refuserait) : envoyez-le au Store.

### Soumettre au Store

Dans Partner Center, créez une soumission :

- **Pricing and availability** : gratuit. Pour le pilote, choisissez une visibilité **non découvrable** (« Hidden in the Store, available via direct link ») ou une **audience privée**, pour que seule la boutique pilote l'installe.
- **Properties** : catégorie « Business ». Si une politique de confidentialité est demandée, une page simple suffit (données stockées localement, synchronisation vers le service de la boutique uniquement).
- **Age ratings** : remplissez le questionnaire (application professionnelle, pas de contenu sensible).
- **Packages** : déposez le fichier `.appx`.
- **Capacité `runFullTrust`** : le Store demandera pourquoi l'application en a besoin. Réponse proposée : « Application de caisse Electron de bureau : elle exécute une base SQLite locale et un petit serveur sur 127.0.0.1 pour fonctionner hors ligne, et imprime des reçus sur l'imprimante thermique. »
- **Store listing** (fiche) : en français, avec 1 à 4 captures d'écran (prenez-les avec les données de démonstration).

La certification prend en général quelques jours. Ensuite, sur le PC de la boutique, ouvrez le lien du Store et cliquez sur **Installer** : Smart App Control l'accepte, car le paquet est signé par Microsoft.

### Mises à jour

À chaque nouvelle version, augmentez `version` dans `apps/desktop/package.json` (par exemple `0.1.1`), refaites `npm run desktop:store` et déposez le nouveau paquet dans une nouvelle soumission. Le Store met à jour les PC automatiquement.

### Ce qui change dans la version Store

- Les données et `config.json` restent à leur place pour l'application, mais Windows les range physiquement dans `%LOCALAPPDATA%\Packages\<nom du paquet>\LocalCache\Roaming\Stock Lakay\`. Les menus **Fichier › Ouvrir la configuration** et **Ouvrir le dossier des données** ouvrent automatiquement ce vrai dossier.
- Les sauvegardes restent dans `Documents\Stock Lakay\Sauvegardes`.
- La version Store et la version `.exe` ne partagent pas leurs données. Pour le pilote, installez une seule des deux sur un même PC.

---

## Option B : signer le `.exe` avec un certificat (solution de secours)

1. **Acheter** un certificat de signature de code au nom d'un particulier (« individual », « IV » ou « OV ») chez une autorité reconnue par Microsoft, en version **cloud** pour éviter une clé USB à faire livrer. Exemples : Certum « Standard Code Signing in the Cloud » (SimplySign), SSL.com IV + eSigner. Vérifiez avant de payer que l'autorité accepte un passeport haïtien.
2. **Valider votre identité** auprès de l'autorité (documents demandés, appel de vérification). Comptez quelques jours.
3. **Installer** l'outil de l'autorité sur votre PC (Certum : application SimplySign Desktop + SimplySign sur le téléphone ; SSL.com : eSigner CKA). Une fois connecté, le certificat apparaît dans Windows comme une carte à puce.
4. **Trouver l'empreinte** du certificat :

   ```powershell
   Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert | Format-List Subject, Thumbprint, NotAfter
   ```

5. **Construire l'installateur signé** :

   ```powershell
   $env:WIN_SIGN_CERT_SHA1 = "EMPREINTE_DU_CERTIFICAT"   # le Thumbprint affiché ci-dessus
   npm run desktop:win
   ```

   Sont signés : `Stock Lakay.exe`, l'installateur, les DLL d'Electron et le module SQLite (`.node`), car Smart App Control examine aussi les DLL chargées. L'horodatage utilise `http://timestamp.digicert.com` (modifiable avec `WIN_SIGN_TIMESTAMP_URL`), pour que la signature reste valable après l'expiration du certificat.

6. **Vérifier** : clic droit sur `apps\desktop\out\Stock Lakay Setup 0.1.0.exe` › **Propriétés** › onglet **Signatures numériques** : votre nom doit apparaître.

Limite connue : même signée, une application toute neuve peut encore être bloquée tant que Microsoft ne lui a pas construit de réputation. Si c'est le cas, signalez l'application à Microsoft (<https://www.microsoft.com/wdsi/filesubmission>, choix « Software developer ») plutôt que de désactiver la protection.

Autre possibilité : si l'autorité fournit un fichier `.pfx` (rare depuis 2023), utilisez `WIN_CSC_LINK` (chemin du fichier) et `WIN_CSC_KEY_PASSWORD` à la place de `WIN_SIGN_CERT_SHA1`.

---

## Option C : Azure Artifact Signing (si l'éligibilité change)

Non disponible aujourd'hui pour un particulier en Haïti. Si un jour vous y avez droit (par exemple via une société enregistrée aux États-Unis, au Canada, dans l'UE ou au Royaume-Uni), la configuration est prête :

```powershell
$env:AZURE_TENANT_ID = "..."; $env:AZURE_CLIENT_ID = "..."; $env:AZURE_CLIENT_SECRET = "..."
$env:AZURE_SIGN_ENDPOINT = "https://eus.codesigning.azure.net"
$env:AZURE_SIGN_ACCOUNT = "nom-du-compte"
$env:AZURE_SIGN_PROFILE = "nom-du-profil-de-certificat"
$env:AZURE_SIGN_PUBLISHER_NAME = "Nom exact du certificat"
npm run desktop:win
```

---

## Récapitulatif des commandes

| Commande | Résultat |
|---|---|
| `npm run desktop` | Lance l'application sans l'installer (développement) |
| `npm run desktop:dir` | Dossier `apps/desktop/out/win-unpacked` non empaqueté, pour un test rapide |
| `npm run desktop:win` | Installateur `.exe`, signé si une variable de signature est définie (option B ou C) |
| `npm run desktop:store` | Paquet `.appx` à envoyer au Microsoft Store (option A) |

Le workflow GitHub **Paquets Windows** construit l'installateur et le paquet Store (non signés) à chaque pull request qui touche l'application, pour vérifier que l'empaquetage fonctionne.
