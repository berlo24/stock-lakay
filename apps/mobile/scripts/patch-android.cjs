// Autorise les appels HTTP vers le service de synchronisation du réseau local (ex. http://192.168.1.10:4000)
// et l'accès à la caméra pour le scan.
const fs = require('fs');
const f = 'android/app/src/main/AndroidManifest.xml';
let x = fs.readFileSync(f, 'utf8');
if (!x.includes('usesCleartextTraffic')) x = x.replace('<application', '<application android:usesCleartextTraffic="true"');
if (!x.includes('android.permission.CAMERA')) x = x.replace('<application', '<uses-permission android:name="android.permission.CAMERA" />\n    <application');
fs.writeFileSync(f, x);
console.log('AndroidManifest.xml mis à jour (HTTP local + caméra)');
