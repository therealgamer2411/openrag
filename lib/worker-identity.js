'use strict';

const crypto = require('node:crypto');

const VERSION = 1;
const WORKER_ID = /^[A-Za-z0-9._-]{1,80}$/;
const PEER_ID = /^[A-Za-z0-9._:-]{1,120}$/;
const CHALLENGE_BYTES = 32;
const DEFAULT_MAX_AGE_MS = 60_000;

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function canonicalize(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalize).join(',') + ']';
  if (isObject(value)) {
    return '{' + Object.keys(value).sort().map(key =>
      JSON.stringify(key) + ':' + canonicalize(value[key])
    ).join(',') + '}';
  }
  return JSON.stringify(value);
}

function asPrivateKey(value) {
  return value && value.type === 'private' && value.asymmetricKeyType
    ? value : crypto.createPrivateKey(value);
}

function asPublicKey(value) {
  return value && value.type === 'public' && value.asymmetricKeyType
    ? value : crypto.createPublicKey(value);
}

function publicKeyFingerprint(publicKeyInput) {
  const publicKey = asPublicKey(publicKeyInput);
  if (publicKey.asymmetricKeyType !== 'ed25519') {
    throw new TypeError('Worker identity key must be Ed25519');
  }
  const der = publicKey.export({ type: 'spki', format: 'der' });
  return crypto.createHash('sha256').update(der).digest('hex');
}

function generateWorkerIdentityKeyPair() {
  return crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });
}

function createWorkerIdentityChallenge() {
  return crypto.randomBytes(CHALLENGE_BYTES).toString('base64url');
}

function validChallenge(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value)) return false;
  try {
    const decoded = Buffer.from(value, 'base64url');
    return decoded.length === CHALLENGE_BYTES && decoded.toString('base64url') === value;
  } catch {
    return false;
  }
}

function createWorkerIdentityProof(options) {
  const input = options || {};
  const privateKey = asPrivateKey(input.privateKey);
  if (privateKey.asymmetricKeyType !== 'ed25519') {
    throw new TypeError('Worker identity key must be Ed25519');
  }
  if (typeof input.workerId !== 'string' || !WORKER_ID.test(input.workerId)) {
    throw new TypeError('A valid worker ID is required');
  }
  if (!validChallenge(input.challenge)) {
    throw new TypeError('A fresh 32-byte coordinator challenge is required');
  }
  const peerId = input.peerId === undefined ? null : input.peerId;
  if (peerId !== null && (typeof peerId !== 'string' || !PEER_ID.test(peerId))) {
    throw new TypeError('Invalid transport peer ID');
  }
  const now = Number.isFinite(input.now) ? input.now : Date.now();
  const payload = {
    version: VERSION,
    workerId: input.workerId,
    challenge: input.challenge,
    peerId,
    issuedAt: new Date(now).toISOString(),
    publicKeyFingerprint: publicKeyFingerprint(crypto.createPublicKey(privateKey))
  };
  const signature = crypto.sign(null, Buffer.from(canonicalize(payload), 'utf8'), privateKey).toString('base64');
  return { payload, signature, algorithm: 'Ed25519' };
}

function verifyWorkerIdentityProof(proof, options) {
  try {
    const input = options || {};
    if (!isObject(proof) || !isObject(proof.payload) ||
        proof.algorithm !== 'Ed25519' || typeof proof.signature !== 'string') {
      return { ok: false, reason: 'malformed-proof' };
    }
    const publicKey = asPublicKey(input.publicKey);
    if (publicKey.asymmetricKeyType !== 'ed25519') {
      return { ok: false, reason: 'invalid-worker-key' };
    }
    const payload = proof.payload;
    if (payload.version !== VERSION || typeof payload.workerId !== 'string' ||
        !WORKER_ID.test(payload.workerId) || !validChallenge(payload.challenge) ||
        (payload.peerId !== null && (typeof payload.peerId !== 'string' || !PEER_ID.test(payload.peerId)))) {
      return { ok: false, reason: 'invalid-proof-payload' };
    }
    if (payload.challenge !== input.expectedChallenge ||
        payload.workerId !== input.expectedWorkerId) {
      return { ok: false, reason: 'challenge-or-worker-mismatch' };
    }
    if (Object.hasOwn(input, 'expectedPeerId') && payload.peerId !== input.expectedPeerId) {
      return { ok: false, reason: 'peer-id-mismatch' };
    }
    const fingerprint = publicKeyFingerprint(publicKey);
    if (payload.publicKeyFingerprint !== fingerprint) {
      return { ok: false, reason: 'public-key-fingerprint-mismatch' };
    }
    const signature = Buffer.from(proof.signature, 'base64');
    if (signature.length !== 64 ||
        !crypto.verify(null, Buffer.from(canonicalize(payload), 'utf8'), publicKey, signature)) {
      return { ok: false, reason: 'invalid-proof-signature' };
    }
    const now = Number.isFinite(input.now) ? input.now : Date.now();
    const maxAgeMs = input.maxAgeMs === undefined ? DEFAULT_MAX_AGE_MS : input.maxAgeMs;
    const issuedAt = Date.parse(payload.issuedAt);
    if (!Number.isInteger(maxAgeMs) || maxAgeMs < 1000 || maxAgeMs > 5 * 60 * 1000 ||
        !Number.isFinite(issuedAt) || issuedAt > now + 30_000 || now - issuedAt > maxAgeMs) {
      return { ok: false, reason: 'proof-expired-or-invalid-time' };
    }
    return {
      ok: true,
      reason: null,
      workerId: payload.workerId,
      peerId: payload.peerId,
      publicKeyFingerprint: fingerprint
    };
  } catch {
    return { ok: false, reason: 'malformed-proof' };
  }
}

module.exports = {
  VERSION, DEFAULT_MAX_AGE_MS,
  canonicalize, publicKeyFingerprint, generateWorkerIdentityKeyPair,
  createWorkerIdentityChallenge, createWorkerIdentityProof,
  verifyWorkerIdentityProof
};
