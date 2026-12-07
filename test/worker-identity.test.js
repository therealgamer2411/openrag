'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  generateWorkerIdentityKeyPair,
  createWorkerIdentityChallenge,
  createWorkerIdentityProof,
  verifyWorkerIdentityProof,
  publicKeyFingerprint
} = require('../lib/worker-identity');

function fixture(peerId = 'peer-node-7') {
  const keys = generateWorkerIdentityKeyPair();
  const challenge = createWorkerIdentityChallenge();
  const now = Date.now();
  const proof = createWorkerIdentityProof({
    workerId: 'worker-7', challenge, peerId,
    privateKey: keys.privateKey, now
  });
  return { ...keys, challenge, proof, now, peerId };
}

test('worker proves possession of its Ed25519 key for the coordinator challenge', () => {
  const f = fixture();
  const result = verifyWorkerIdentityProof(f.proof, {
    publicKey: f.publicKey, expectedChallenge: f.challenge,
    expectedWorkerId: 'worker-7', expectedPeerId: f.peerId, now: f.now + 100
  });
  assert.equal(result.ok, true);
  assert.equal(result.workerId, 'worker-7');
  assert.equal(result.peerId, f.peerId);
  assert.equal(result.publicKeyFingerprint, publicKeyFingerprint(f.publicKey));
});

test('proof is rejected for a different challenge or worker ID', () => {
  const f = fixture();
  assert.equal(verifyWorkerIdentityProof(f.proof, {
    publicKey: f.publicKey, expectedChallenge: createWorkerIdentityChallenge(),
    expectedWorkerId: 'worker-7', now: f.now
  }).reason, 'challenge-or-worker-mismatch');
  assert.equal(verifyWorkerIdentityProof(f.proof, {
    publicKey: f.publicKey, expectedChallenge: f.challenge,
    expectedWorkerId: 'worker-other', now: f.now
  }).reason, 'challenge-or-worker-mismatch');
});

test('proof binds the advertised transport peer ID', () => {
  const f = fixture();
  assert.equal(verifyWorkerIdentityProof(f.proof, {
    publicKey: f.publicKey, expectedChallenge: f.challenge,
    expectedWorkerId: 'worker-7', expectedPeerId: 'attacker-peer', now: f.now
  }).reason, 'peer-id-mismatch');
});

test('proof rejects payload tampering and a different public key', () => {
  const f = fixture();
  const changed = structuredClone(f.proof);
  changed.payload.peerId = 'attacker-peer';
  assert.equal(verifyWorkerIdentityProof(changed, {
    publicKey: f.publicKey, expectedChallenge: f.challenge,
    expectedWorkerId: 'worker-7', now: f.now
  }).reason, 'invalid-proof-signature');
  const other = generateWorkerIdentityKeyPair();
  assert.equal(verifyWorkerIdentityProof(f.proof, {
    publicKey: other.publicKey, expectedChallenge: f.challenge,
    expectedWorkerId: 'worker-7', now: f.now
  }).reason, 'public-key-fingerprint-mismatch');
});

test('expired proofs are rejected', () => {
  const f = fixture();
  assert.equal(verifyWorkerIdentityProof(f.proof, {
    publicKey: f.publicKey, expectedChallenge: f.challenge,
    expectedWorkerId: 'worker-7', now: f.now + 61_000
  }).reason, 'proof-expired-or-invalid-time');
});

test('proof can establish worker identity before a peer transport is available', () => {
  const f = fixture(null);
  assert.equal(f.proof.payload.peerId, null);
  assert.equal(verifyWorkerIdentityProof(f.proof, {
    publicKey: f.publicKey, expectedChallenge: f.challenge,
    expectedWorkerId: 'worker-7', expectedPeerId: null, now: f.now
  }).ok, true);
});

test('malformed challenges and invalid worker identifiers are rejected', () => {
  const f = fixture();
  assert.throws(() => createWorkerIdentityProof({
    workerId: 'bad worker id', challenge: f.challenge, privateKey: f.privateKey
  }), /worker ID/);
  assert.throws(() => createWorkerIdentityProof({
    workerId: 'worker-7', challenge: 'not-a-random-challenge', privateKey: f.privateKey
  }), /challenge/);
});
