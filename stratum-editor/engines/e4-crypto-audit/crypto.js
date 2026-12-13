// Crypto primitives, Node's crypto module only: scrypt, AES-256-GCM, SHA-256, Ed25519.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import 'dotenv/config';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const KEY_DIR = process.env.KEY_DIR || path.join(root, 'keys');

// ---------------------------------------------------------------- Hashing
export const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');

// Deterministic JSON (sorted keys), so equal values always hash the same.
export function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort();
  return '{' + keys.map((key) => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
}

export const contentHash = (text) => sha256('stratum-block:' + text);

// ---------------------------------------------------------------- Passwords
const SCRYPT = { N: 16384, r: 8, p: 1 };

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 32, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifyPassword(password, stored) {
  const [algorithm, N, r, p, salt, hash] = String(stored).split('$');
  if (algorithm !== 'scrypt') return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = crypto.scryptSync(password, Buffer.from(salt, 'base64'), expected.length, { N: +N, r: +r, p: +p });
  // constant-time compare
  return crypto.timingSafeEqual(expected, actual);
}

// ---------------------------------------------------------------- Session tokens
export const newToken = () => crypto.randomBytes(32).toString('base64url');
export const tokenHash = (token) => sha256('stratum-session:' + token);

// ---------------------------------------------------------------- Key files

function loadOrCreate(fileName, create) {
  const filePath = path.join(KEY_DIR, fileName);
  if (fs.existsSync(filePath)) return fs.readFileSync(filePath, 'utf8');
  fs.mkdirSync(KEY_DIR, { recursive: true });
  const contents = create();
  fs.writeFileSync(filePath, contents, { mode: 0o600 });
  return contents;
}

let dataKey = null;

function getDataKey() {
  if (!dataKey) {
    const base64Key = process.env.DATA_KEY || loadOrCreate('data.key', () => crypto.randomBytes(32).toString('base64'));
    dataKey = Buffer.from(base64Key.trim(), 'base64');
    if (dataKey.length !== 32) throw new Error('DATA_KEY must be 32 bytes (base64)');
  }
  return dataKey;
}

export const ENCRYPT_AT_REST = (process.env.ENCRYPT_AT_REST ?? 'true') !== 'false';

// AES-256-GCM. Output: "v1." + base64(iv[12] | tag[16] | ciphertext).
// aad binds the ciphertext to its row (e.g. the block id), so ciphertexts can't be swapped between rows.
export function encrypt(plaintext, aad) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getDataKey(), iv);
  cipher.setAAD(Buffer.from(aad));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return 'v1.' + Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64');
}

export function decrypt(blob, aad) {
  if (!blob.startsWith('v1.')) throw new Error('unknown ciphertext format');
  const raw = Buffer.from(blob.slice(3), 'base64');
  const iv = raw.subarray(0, 12);
  const authTag = raw.subarray(12, 28);
  const ciphertext = raw.subarray(28);

  const decipher = crypto.createDecipheriv('aes-256-gcm', getDataKey(), iv);
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

// ---------------------------------------------------------------- Ed25519 signing keys for the audit log
let signing = null;

export function signingKeys() {
  if (!signing) {
    const privatePem = loadOrCreate('audit_ed25519.pem', () => {
      const { privateKey } = crypto.generateKeyPairSync('ed25519');
      return privateKey.export({ type: 'pkcs8', format: 'pem' });
    });
    const privateKey = crypto.createPrivateKey(privatePem);
    const publicKey = crypto.createPublicKey(privateKey);
    const publicPem = publicKey.export({ type: 'spki', format: 'pem' });

    loadOrCreate('audit_ed25519.pub.pem', () => publicPem);

    const keyId = sha256(publicKey.export({ type: 'spki', format: 'der' })).slice(0, 16);
    signing = { privateKey, publicKey, publicPem, keyId };
  }
  return signing;
}

export const sign = (hexHash) =>
  crypto.sign(null, Buffer.from(hexHash, 'hex'), signingKeys().privateKey).toString('base64');

export function verifySignature(hexHash, signatureBase64, publicKey = signingKeys().publicKey) {
  try {
    return crypto.verify(null, Buffer.from(hexHash, 'hex'), publicKey, Buffer.from(signatureBase64, 'base64'));
  } catch {
    return false;
  }
}
