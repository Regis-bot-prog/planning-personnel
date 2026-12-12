// Dérive la paire de clés des notifications (VAPID) d'un secret unique VAPID_SEED,
// pour ne jamais avoir à copier de clé privée à la main. Écrit les valeurs dans $GITHUB_ENV.
import crypto from 'node:crypto';
import fs from 'node:fs';

const seed = process.env.VAPID_SEED;
if (!seed || seed.length < 20) {
	console.log('VAPID_SEED absent : notifications sur le téléphone désactivées.');
	process.exit(0);
}
const priv = crypto.createHash('sha256').update('planning-vapid:' + seed).digest();
const ecdh = crypto.createECDH('prime256v1');
ecdh.setPrivateKey(priv);
const pub = ecdh.getPublicKey();
const b64 = (b) => b.toString('base64url');
console.log(`::add-mask::${b64(priv)}`);
if (process.env.GITHUB_ENV) {
	fs.appendFileSync(process.env.GITHUB_ENV, `VAPID_PUBLIC_KEY=${b64(pub)}\nVAPID_PRIVATE_KEY=${b64(priv)}\n`);
}
console.log('Clé publique VAPID :', b64(pub));
