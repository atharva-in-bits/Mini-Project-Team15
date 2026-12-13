// E4: crypto primitives (no database needed).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  encrypt, decrypt, canonical, sha256, contentHash, sign, verifySignature,
  hashPassword, verifyPassword, tokenHash,
} from '../engines/e4-crypto-audit/crypto.js';
import { hashEntry, GENESIS } from '../engines/e4-crypto-audit/audit-chain.js';

test('AES-256-GCM: round-trip, fresh IV, AAD binding, tamper detection', () => {
  const first = encrypt('Clause 1.1 text', 'block:x');
  const second = encrypt('Clause 1.1 text', 'block:x');
  assert.notEqual(first, second, 'random IV: same plaintext encrypts differently');
  assert.equal(decrypt(first, 'block:x'), 'Clause 1.1 text');

  assert.throws(() => decrypt(first, 'block:y'), 'ciphertext bound to its row');

  const raw = Buffer.from(first.slice(3), 'base64');
  raw[20] ^= 1;
  assert.throws(() => decrypt('v1.' + raw.toString('base64'), 'block:x'), 'GCM tag catches bit flips');
});

test('canonical JSON is key-order independent; SHA-256 test vector', () => {
  assert.equal(canonical({ b: 1, a: { d: 2, c: [3] } }), canonical({ a: { c: [3], d: 2 }, b: 1 }));
  assert.equal(sha256('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.notEqual(contentHash('x'), contentHash('x '));
});

test('Ed25519: valid signature verifies, altered hash or other key fails', () => {
  const hash = sha256('entry');
  const signature = sign(hash);
  assert.ok(verifySignature(hash, signature));
  assert.ok(!verifySignature(sha256('entry2'), signature));

  const someoneElsesKey = crypto.generateKeyPairSync('ed25519').publicKey;
  assert.ok(!verifySignature(hash, signature, someoneElsesKey));
});

test('every audit field and the previous link feed the entry hash', () => {
  const entry = {
    document_id: 'd', seq: 1, event_type: 'edit', actor_id: 'u',
    payload: { revision: 1 }, recorded_at: '2026-01-01T00:00:00.000Z', prev_hash: GENESIS,
  };
  const originalHash = hashEntry(entry);

  const changes = [
    ['seq', 2],
    ['event_type', 'x'],
    ['actor_id', 'v'],
    ['payload', { revision: 2 }],
    ['recorded_at', 'z'],
    ['prev_hash', 'f'.repeat(64)],
  ];
  for (const [field, value] of changes) {
    assert.notEqual(hashEntry({ ...entry, [field]: value }), originalHash, `${field} must be covered`);
  }
});

test('scrypt passwords and hashed session tokens', () => {
  const stored = hashPassword('correct horse');
  assert.ok(stored.startsWith('scrypt$'));
  assert.ok(verifyPassword('correct horse', stored));
  assert.ok(!verifyPassword('wrong', stored));
  assert.notEqual(hashPassword('correct horse'), stored, 'random salt');
  assert.match(tokenHash('t'), /^[0-9a-f]{64}$/);
});
