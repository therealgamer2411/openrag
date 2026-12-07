'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { generateKeyPairSync } = require('node:crypto');

const outputDir = path.resolve(process.argv[2] || path.join(__dirname, '..', 'keys'));
const privatePath = path.join(outputDir, 'manifest-private.pem');
const publicPath = path.join(outputDir, 'manifest-public.pem');
if (fs.existsSync(privatePath) || fs.existsSync(publicPath)) {
  console.error('Key files already exist. Back them up; move them aside before generating a replacement.');
  process.exit(1);
}
fs.mkdirSync(outputDir, { recursive: true, mode: 0o700 });
const { privateKey, publicKey } = generateKeyPairSync('ed25519', {
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' }
});
fs.writeFileSync(privatePath, privateKey, { mode: 0o600, flag: 'wx' });
fs.writeFileSync(publicPath, publicKey, { mode: 0o644, flag: 'wx' });
console.log('Generated Ed25519 task-manifest key pair:');
console.log('  private (coordinator only): ' + privatePath);
console.log('  public  (copy to workers): ' + publicPath);
console.log('Never copy the private key to a worker host or commit either key.');
