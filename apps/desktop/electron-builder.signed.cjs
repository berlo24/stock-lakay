// Configuration de compilation SIGNÉE de l'installateur Windows.
// Deux méthodes, choisies par variables d'environnement (aucun secret dans le dépôt) :
//
//  A) Azure Artifact Signing (ex-Trusted Signing) :
//     SL_SIGN_PUBLISHER        nom de l'éditeur exactement comme sur le certificat
//     SL_AZURE_ENDPOINT        ex. https://eus.codesigning.azure.net
//     SL_AZURE_ACCOUNT         nom du compte de signature
//     SL_AZURE_PROFILE         nom du profil de certificat
//     AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_CLIENT_SECRET  (application Entra ID autorisée à signer)
//
//  B) Certificat de signature de code (fichier .pfx d'une autorité de certification) :
//     SL_SIGN_PUBLISHER, CSC_LINK (chemin du .pfx), CSC_KEY_PASSWORD
//
// Commande : npm run dist:win:signed  (dans apps/desktop)
const base = require('./package.json').build;

const publisher = process.env.SL_SIGN_PUBLISHER;
const azure = ['SL_AZURE_ENDPOINT', 'SL_AZURE_ACCOUNT', 'SL_AZURE_PROFILE'].every((k) => process.env[k]);
const pfx = !!process.env.CSC_LINK;

if (!publisher || (!azure && !pfx)) {
  console.error('Signature impossible : définissez SL_SIGN_PUBLISHER et soit SL_AZURE_ENDPOINT/SL_AZURE_ACCOUNT/SL_AZURE_PROFILE (+ AZURE_TENANT_ID/AZURE_CLIENT_ID/AZURE_CLIENT_SECRET), soit CSC_LINK/CSC_KEY_PASSWORD. Voir docs/SIGNATURE-WINDOWS.md');
  process.exit(1);
}

module.exports = {
  ...base,
  forceCodeSigning: true, // échoue plutôt que de produire un .exe non signé
  win: {
    ...base.win,
    ...(azure
      ? { azureSignOptions: { publisherName: publisher, endpoint: process.env.SL_AZURE_ENDPOINT, codeSigningAccountName: process.env.SL_AZURE_ACCOUNT, certificateProfileName: process.env.SL_AZURE_PROFILE } }
      : { signtoolOptions: { publisherName: publisher } }),
  },
};
