# Signer l'installateur Windows

## Pourquoi
Windows 11 avec le **Contrôle intelligent des applications** (Smart App Control) bloque les programmes non signés. Sur le PC de test, l'installation de `Stock Lakay Setup 0.1.0.exe` a réussi, mais le lancement a été refusé : « An Application Control policy has blocked this file ». SmartScreen affiche aussi « éditeur inconnu ». Il faut donc signer l'application avant de l'installer dans les magasins.

## Choisir une méthode

| Méthode | Coût indicatif | Conditions |
|---|---|---|
| **A. Azure Artifact Signing** (ex-Trusted Signing) | environ 10 $ US par mois (offre de base) | Compte Azure. **Vérification d'identité réservée à certains pays** (pour l'instant surtout les États-Unis, le Canada, l'UE et le Royaume-Uni). Une entreprise enregistrée en Haïti peut ne pas être éligible : vérifiez avant de payer. |
| **B. Certificat de signature de code OV** d'une autorité de certification (SSL.com, Sectigo, DigiCert, Certum…) | environ 200 à 500 $ US par an | Vérification de l'entreprise ou de la personne. Depuis 2023, la clé est fournie sur un jeton matériel ou dans un HSM en ligne. |

Avec un certificat OV, SmartScreen peut encore avertir tant que l'application n'a pas acquis de « réputation ». Smart App Control accepte en revanche les applications signées par une autorité reconnue.

## A. Azure Artifact Signing
1. Dans le portail Azure, créez un **compte Artifact Signing**, puis faites la **validation d'identité** (organisation ou individu).
2. Créez un **profil de certificat** « Public Trust ».
3. Créez une **application Entra ID** (inscription d'application avec un secret) et donnez-lui le rôle *Artifact Signing Certificate Profile Signer* sur le compte.
4. Sur le PC de compilation (PowerShell) :
   ```powershell
   $env:SL_SIGN_PUBLISHER = "Nom exact de l'éditeur"
   $env:SL_AZURE_ENDPOINT = "https://eus.codesigning.azure.net"   # selon la région du compte
   $env:SL_AZURE_ACCOUNT  = "nom-du-compte"
   $env:SL_AZURE_PROFILE  = "nom-du-profil"
   $env:AZURE_TENANT_ID = "..."; $env:AZURE_CLIENT_ID = "..."; $env:AZURE_CLIENT_SECRET = "..."
   cd apps\desktop
   npm run dist:win:signed
   ```
   electron-builder installe et utilise le module PowerShell `TrustedSigning` pour signer.

## B. Certificat dans un fichier .pfx
```powershell
$env:SL_SIGN_PUBLISHER = "Nom exact de l'éditeur"
$env:CSC_LINK = "C:\chemin\certificat.pfx"
$env:CSC_KEY_PASSWORD = "mot de passe du certificat"
cd apps\desktop
npm run dist:win:signed
```
Pour un certificat sur jeton matériel ou dans un HSM en ligne, suivez la procédure de l'autorité de certification. Selon le fournisseur, il faudra peut-être ajouter dans `electron-builder.signed.cjs` une fonction `sign` personnalisée qui appelle son outil.

## Vérifier
```powershell
Get-AuthenticodeSignature "apps\desktop\out\Stock Lakay Setup 0.1.0.exe"
```
Le statut doit être `Valid`. Installez ensuite l'application sur un PC où le Contrôle intelligent des applications est actif.

Ne mettez jamais de secret (mot de passe, secret client, .pfx) dans le dépôt. `forceCodeSigning` fait échouer la compilation si la signature ne se fait pas.
