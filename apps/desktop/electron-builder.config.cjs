// Configuration electron-builder de la caisse Windows.
// Aucun secret ici : la signature se règle uniquement par variables d'environnement (voir docs/SIGNATURE-WINDOWS.md).
//
// Trois façons de construire :
//   1. npm run desktop:store  -> paquet .appx pour le Microsoft Store (le Store le signe gratuitement).
//      Variables : STORE_IDENTITY_NAME, STORE_PUBLISHER, STORE_PUBLISHER_DISPLAY_NAME (copiées depuis Partner Center).
//   2. npm run desktop:win    -> installateur .exe (NSIS), signé si l'une de ces variables est présente :
//      - WIN_SIGN_CERT_SHA1       empreinte SHA1 d'un certificat installé dans Windows (clé USB, Certum SimplySign,
//                                 SSL.com eSigner CKA...). Optionnel : WIN_SIGN_PUBLISHER_NAME, WIN_SIGN_TIMESTAMP_URL.
//      - WIN_CSC_LINK + WIN_CSC_KEY_PASSWORD   fichier .pfx (lu directement par electron-builder).
//      - AZURE_SIGN_ENDPOINT + AZURE_SIGN_ACCOUNT + AZURE_SIGN_PROFILE + AZURE_SIGN_PUBLISHER_NAME
//                                 Azure Artifact Signing (avec AZURE_TENANT_ID / AZURE_CLIENT_ID / AZURE_CLIENT_SECRET).
//      Sans aucune de ces variables, l'installateur est construit sans signature (comme avant).
//   3. npm run desktop:dir    -> dossier non empaqueté, pour un test rapide.

const env = process.env;
const nonVide = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);

// Smart App Control examine aussi les DLL chargées : on signe donc les .dll d'Electron et le module SQLite (.node),
// pas seulement Stock Lakay.exe et l'installateur.
const EXTENSIONS_A_SIGNER = ['.dll', '.node'];

function signatureWindows() {
  const sha1 = nonVide(env.WIN_SIGN_CERT_SHA1);
  const azure = nonVide(env.AZURE_SIGN_ENDPOINT);
  if (sha1 && azure) throw new Error('Choisissez une seule méthode de signature : WIN_SIGN_CERT_SHA1 ou AZURE_SIGN_ENDPOINT, pas les deux.');
  if (azure) {
    const requis = ['AZURE_SIGN_ACCOUNT', 'AZURE_SIGN_PROFILE', 'AZURE_SIGN_PUBLISHER_NAME'];
    const manquants = requis.filter((k) => !nonVide(env[k]));
    if (manquants.length) throw new Error(`Signature Azure : variable(s) manquante(s) : ${manquants.join(', ')}`);
    return {
      signExts: EXTENSIONS_A_SIGNER,
      azureSignOptions: {
        endpoint: azure,
        codeSigningAccountName: env.AZURE_SIGN_ACCOUNT.trim(),
        certificateProfileName: env.AZURE_SIGN_PROFILE.trim(),
        publisherName: env.AZURE_SIGN_PUBLISHER_NAME.trim(),
      },
    };
  }
  if (sha1) {
    return {
      signExts: EXTENSIONS_A_SIGNER,
      signtoolOptions: {
        certificateSha1: sha1.replace(/\s+/g, '').toUpperCase(),
        signingHashAlgorithms: ['sha256'],
        rfc3161TimeStampServer: nonVide(env.WIN_SIGN_TIMESTAMP_URL) || 'http://timestamp.digicert.com',
        ...(nonVide(env.WIN_SIGN_PUBLISHER_NAME) ? { publisherName: env.WIN_SIGN_PUBLISHER_NAME.trim() } : {}),
      },
    };
  }
  // WIN_CSC_LINK / CSC_LINK (fichier .pfx) sont lus directement par electron-builder.
  if (nonVide(env.WIN_CSC_LINK) || nonVide(env.CSC_LINK)) return { signExts: EXTENSIONS_A_SIGNER };
  return {};
}

module.exports = {
  appId: 'ht.stocklakay.caisse',
  productName: 'Stock Lakay',
  copyright: 'Stock Lakay',
  directories: { output: 'out', buildResources: 'build' },
  files: ['main.js', 'web/**', 'package.json'],
  asarUnpack: ['**/node_modules/better-sqlite3/**'],
  npmRebuild: true,
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    icon: 'build/icon.png',
    ...signatureWindows(),
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    shortcutName: 'Stock Lakay',
  },
  // Paquet Microsoft Store. Les valeurs réelles viennent de Partner Center › Identité du produit.
  // Les valeurs par défaut permettent seulement une construction de test ; le Store refusera un paquet qui ne les remplace pas.
  appx: {
    identityName: nonVide(env.STORE_IDENTITY_NAME) || 'StockLakay.Caisse',
    publisher: nonVide(env.STORE_PUBLISHER) || 'CN=StockLakay-Test',
    publisherDisplayName: nonVide(env.STORE_PUBLISHER_DISPLAY_NAME) || 'Stock Lakay',
    displayName: 'Stock Lakay',
    applicationId: 'StockLakay',
    backgroundColor: '#0b5d4b',
    languages: ['fr-FR'],
  },
};
