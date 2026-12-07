'use strict';

const crypto = require('node:crypto');

const VERSION = 1;
const MAX_CLOCK_SKEW_MS = 30_000;
const NONCE_PATTERN = /^[A-Za-z0-9_-]{22}$/;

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

function publicKeyFingerprint(publicKeyInput) {
  const publicKey = publicKeyInput && publicKeyInput.type === 'public'
    ? publicKeyInput : crypto.createPublicKey(publicKeyInput);
  if (publicKey.asymmetricKeyType !== 'ed25519') throw new TypeError('Worker request key must be Ed25519');
  return crypto.createHash('sha256')
    .update(publicKey.export({ type: 'spki', format: 'der' }))
    .digest('hex');
}

function requestPayload(input) {
  const body = input.body === undefined ? {} : input.body;
  return {
    version: VERSION,
    workerId: input.workerId,
    method: String(input.method || 'POST').toUpperCase(),
    path: input.path,
    timestamp: input.timestamp,
    nonce: input.nonce,
    bodySha256: crypto.createHash('sha256').update(canonicalize(body), 'utf8').digest('hex')
  };
}

function createWorkerRequestAuth(options) {
  const input = options || {};
  const privateKey = input.privateKey && input.privateKey.type === 'private'
    ? input.privateKey : crypto.createPrivateKey(input.privateKey);
  if (privateKey.asymmetricKeyType !== 'ed25519') throw new TypeError('Worker request key must be Ed25519');
  if (typeof input.workerId !== 'string' || !/^[A-Za-z0-9._-]{1,80}$/.test(input.workerId)) {
    throw new TypeError('A valid worker ID is required');
  }
  if (typeof input.path !== 'string' || !input.path.startsWith('/api/worker/')) {
    throw new TypeError('A worker API path is required');
  }
  const timestamp = new Date(Number.isFinite(input.now) ? input.now : Date.now()).toISOString();
  const nonce = crypto.randomBytes(16).toString('base64url');
  const payload = requestPayload({ ...input, timestamp, nonce });
  const signature = crypto.sign(null, Buffer.from(canonicalize(payload), 'utf8'), privateKey).toString('base64');
  return {
    'x-openrag-worker-fingerprint': publicKeyFingerprint(crypto.createPublicKey(privateKey)),
    'x-openrag-worker-timestamp': timestamp,
    'x-openrag-worker-nonce': nonce,
    'x-openrag-worker-signature': signature
  };
}

function verifyWorkerRequestAuth(options) {
  try {
    const input = options || {};
    const headers = input.headers || {};
    const timestamp = headers['x-openrag-worker-timestamp'];
    const nonce = headers['x-openrag-worker-nonce'];
    const signatureValue = headers['x-openrag-worker-signature'];
    const fingerprint = headers['x-openrag-worker-fingerprint'];
    if (typeof timestamp !== 'string' || typeof nonce !== 'string' ||
        !NONCE_PATTERN.test(nonce) || typeof signatureValue !== 'string' ||
        typeof fingerprint !== 'string') return { ok: false, reason: 'missing-request-proof' };
    const publicKey = input.publicKey && input.publicKey.type === 'public'
      ? input.publicKey : crypto.createPublicKey(input.publicKey);
    if (publicKey.asymmetricKeyType !== 'ed25519') return { ok: false, reason: 'invalid-worker-key' };
    const expectedFingerprint = publicKeyFingerprint(publicKey);
    if (fingerprint !== expectedFingerprint) return { ok: false, reason: 'worker-key-mismatch' };
    const timestampMs = Date.parse(timestamp);
    const now = Number.isFinite(input.now) ? input.now : Date.now();
    if (!Number.isFinite(timestampMs) || Math.abs(now - timestampMs) > MAX_CLOCK_SKEW_MS) {
      return { ok: false, reason: 'request-proof-expired' };
    }
    const payload = requestPayload({
      workerId: input.workerId, method: input.method, path: input.path,
      body: input.body, timestamp, nonce
    });
    const signature = Buffer.from(signatureValue, 'base64');
    if (signature.length !== 64 ||
        !crypto.verify(null, Buffer.from(canonicalize(payload), 'utf8'), publicKey, signature)) {
      return { ok: false, reason: 'invalid-request-signature' };
    }
    return { ok: true, nonce, timestampMs, fingerprint: expectedFingerprint };
  } catch {
    return { ok: false, reason: 'malformed-request-proof' };
  }
}

module.exports = { MAX_CLOCK_SKEW_MS, canonicalize, createWorkerRequestAuth, verifyWorkerRequestAuth };
