'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { generateKeyPairSync } = require('node:crypto');
const { createWorkerRequestAuth, verifyWorkerRequestAuth } = require('../lib/worker-request-auth');

function fixture() {
  const keys = generateKeyPairSync('ed25519');
  const body = { workerId: 'worker-a', taskId: 'task-1', result: { stdout: 'ok', exitCode: 0 } };
  const options = {
    privateKey: keys.privateKey, workerId: 'worker-a',
    method: 'POST', path: '/api/worker/complete', body
  };
  return { keys, body, options, headers: createWorkerRequestAuth(options) };
}

test('worker request signature binds method, path, worker, and canonical body', () => {
  const f = fixture();
  const result = verifyWorkerRequestAuth({
    headers: f.headers, publicKey: f.keys.publicKey,
    workerId: 'worker-a', method: 'POST', path: '/api/worker/complete', body: f.body
  });
  assert.equal(result.ok, true);
  assert.equal(result.fingerprint, f.headers['x-openrag-worker-fingerprint']);
});

test('worker request signature rejects body, path, method, and worker substitution', () => {
  const f = fixture();
  const verify = overrides => verifyWorkerRequestAuth({
    headers: f.headers, publicKey: f.keys.publicKey,
    workerId: 'worker-a', method: 'POST', path: '/api/worker/complete', body: f.body,
    ...overrides
  });
  assert.equal(verify({ body: { ...f.body, taskId: 'task-other' } }).reason, 'invalid-request-signature');
  assert.equal(verify({ path: '/api/worker/claim' }).reason, 'invalid-request-signature');
  assert.equal(verify({ method: 'GET' }).reason, 'invalid-request-signature');
  assert.equal(verify({ workerId: 'worker-b' }).reason, 'invalid-request-signature');
});

test('worker request proof rejects stale timestamps and malformed nonces', () => {
  const f = fixture();
  assert.equal(verifyWorkerRequestAuth({
    headers: f.headers, publicKey: f.keys.publicKey,
    workerId: 'worker-a', method: 'POST', path: '/api/worker/complete',
    body: f.body, now: Date.now() + 31_000
  }).reason, 'request-proof-expired');
  const malformed = { ...f.headers, 'x-openrag-worker-nonce': 'not-a-nonce' };
  assert.equal(verifyWorkerRequestAuth({
    headers: malformed, publicKey: f.keys.publicKey,
    workerId: 'worker-a', method: 'POST', path: '/api/worker/complete', body: f.body
  }).reason, 'missing-request-proof');
});

test('request signature cannot be verified with a different worker key', () => {
  const f = fixture();
  const other = crypto.generateKeyPairSync('ed25519');
  assert.equal(verifyWorkerRequestAuth({
    headers: f.headers, publicKey: other.publicKey,
    workerId: 'worker-a', method: 'POST', path: '/api/worker/complete', body: f.body
  }).reason, 'worker-key-mismatch');
});
