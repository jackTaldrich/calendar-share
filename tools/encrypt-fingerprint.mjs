// Encrypts the private class list (reference/fingerprint.json) into js/fingerprint.enc.js, which is safe to publish.
// The upload page asks for the passphrase once per browser and decrypts it with the same scheme.
//
//   node tools/encrypt-fingerprint.mjs            (asks for the passphrase)
//   CS_PASSPHRASE=... node tools/encrypt-fingerprint.mjs
//
// Scheme: PBKDF2-SHA256 (310,000 iterations, 16-byte salt) -> AES-256-GCM (12-byte IV).
import { readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { webcrypto as crypto } from 'node:crypto';

const ITER = 310000;
const root = new URL('..', import.meta.url);
const plain = readFileSync(new URL('reference/fingerprint.json', root), 'utf8');
JSON.parse(plain); // must be valid JSON

let pass = process.env.CS_PASSPHRASE;
if (!pass) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  pass = await rl.question('Passphrase: ');
  rl.close();
}
if (!pass || pass.length < 12) throw new Error('Use a passphrase of at least 12 characters.');

const salt = crypto.getRandomValues(new Uint8Array(16));
const iv = crypto.getRandomValues(new Uint8Array(12));
const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain)));
const b64 = (u) => Buffer.from(u).toString('base64');

writeFileSync(new URL('js/fingerprint.enc.js', root),
  `// Encrypted saved-class list (see tools/encrypt-fingerprint.mjs). Safe to publish; useless without the passphrase.\n` +
  `window.CAL_FP_ENC = ${JSON.stringify({ v: 1, iter: ITER, salt: b64(salt), iv: b64(iv), data: b64(data) })};\n`);
console.log('Wrote js/fingerprint.enc.js');
